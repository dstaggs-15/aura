begin;
-- Keep the daily prize in escrow, not counted twice by the weekly pool.
CREATE OR REPLACE FUNCTION aura_private.tick_word_quest()
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare d date:=aura_private.word_day(); r record; contenders uuid[]; word text; funds numeric;
begin
 perform pg_advisory_xact_lock(892614301);
 for r in select day from aura_private.word_rounds where status='tiebreak' and tie_deadline<=now() order by day loop
   perform aura_private.resolve_word_tie(r.day);
 end loop;
 for r in select day,prize_reserved from aura_private.word_rounds where status='open' and day<d order by day for update loop
   select coalesce(array_agg(a.player_id order by a.player_id),'{}') into contenders
   from aura_private.word_attempts a join public.profiles p on p.id=a.player_id and p.is_member
   where a.day=r.day and a.solved and a.guess_count=(
     select min(b.guess_count) from aura_private.word_attempts b join public.profiles bp on bp.id=b.player_id and bp.is_member where b.day=r.day and b.solved
   );
   if cardinality(contenders)>0 and r.prize_reserved=0 then
     select amount into funds from public.tax_bucket where id=1 for update;
     if funds>=20 then
       update public.tax_bucket set amount=amount-20 where id=1;
       update aura_private.word_rounds set prize_reserved=20 where day=r.day;
     end if;
   end if;
   if cardinality(contenders)<=1 then perform aura_private.finish_word_round(r.day,contenders[1]);
   else update aura_private.word_rounds set status='tiebreak',tie_ids=contenders,tie_round=1,tie_deadline=now()+interval '24 hours' where day=r.day;
   end if;
 end loop;
 if not exists(select 1 from aura_private.word_rounds where day=d) then
   select b.word into word from aura_private.word_bank b
   where not exists(select 1 from aura_private.word_rounds old where old.answer=b.word and old.day>=d-365)
   order by random() limit 1;
   if word is null then select b.word into word from aura_private.word_bank b order by random() limit 1; end if;
   insert into aura_private.word_rounds(day,answer) values(d,word);
 end if;
 -- Reserve today's full prize before a weekly payout can spend it.
 if exists(select 1 from aura_private.word_rounds where day=d and status='open' and prize_reserved=0) then
   select amount into funds from public.tax_bucket where id=1 for update;
   if funds>=20 then
     update public.tax_bucket set amount=amount-20 where id=1;
     update aura_private.word_rounds set prize_reserved=20 where day=d and status='open';
   end if;
 end if;
 -- Keep the permanent result/leaderboard but discard old letter-by-letter data.
 update aura_private.word_attempts set guesses='[]' where day<d-45 and guesses<>'[]'::jsonb;
end $function$
;
CREATE OR REPLACE FUNCTION public.aura_word_state()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare uid uuid:=auth.uid(); d date; mine aura_private.word_attempts; result jsonb;
begin
 if uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 perform aura_private.tick_word_quest(); d:=aura_private.word_day();
 select * into mine from aura_private.word_attempts where player_id=uid and day=d;
 select jsonb_build_object(
   'day',d,'funded_prize',(select prize_reserved from aura_private.word_rounds where day=d),'resets_at',((d+1)::timestamp+interval '5 hours') at time zone 'America/Chicago',
   'attempt',case when mine.player_id is null then null else jsonb_build_object('guesses',mine.guesses,'guess_count',mine.guess_count,'solved',mine.solved,'finished',mine.finished_at is not null) end,
   'today',coalesce((select jsonb_agg(jsonb_build_object('id',a.player_id,'name',p.username,'guesses',a.guess_count) order by a.guess_count,a.finished_at,a.player_id) from aura_private.word_attempts a join public.profiles p on p.id=a.player_id and p.is_member where a.day=d and a.solved),'[]'::jsonb),
   'ties',coalesce((select jsonb_agg(jsonb_build_object('day',r.day,'round',r.tie_round,'deadline',r.tie_deadline,'players',cardinality(r.tie_ids),'submitted',(select count(*) from jsonb_object_keys(r.tie_moves)),'mine',r.tie_moves->>uid::text,'prize',r.prize_reserved) order by r.day) from aura_private.word_rounds r where r.status='tiebreak' and uid=any(r.tie_ids)),'[]'::jsonb),
   'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.day desc) from (select r.day,r.answer,r.status,p.username as winner,r.prize_paid as prize from aura_private.word_rounds r left join public.profiles p on p.id=r.winner_id where r.day<d order by r.day desc limit 45) h),'[]'::jsonb),
   'leaders',coalesce((select jsonb_agg(to_jsonb(l) order by l.trophies desc,l.solved desc,l.name) from (select p.id,p.username as name,(select count(*) from aura_private.word_rounds r where r.winner_id=p.id and r.status='settled') trophies,(select count(*) from aura_private.word_attempts a where a.player_id=p.id and a.solved) solved from public.profiles p where p.is_member and exists(select 1 from aura_private.word_attempts a where a.player_id=p.id)) l),'[]'::jsonb)
 ) into result;
 return result;
end $function$
;
CREATE OR REPLACE FUNCTION public.get_square_hunt()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare w date:=aura_private.square_hunt_week(); uid uuid:=auth.uid(); result jsonb;
begin
 if uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 select jsonb_build_object('week',w,
 'word_ties',(select count(*) from aura_private.word_rounds where status='tiebreak' and uid=any(tie_ids)),
 'mine',coalesce((select jsonb_agg(token order by token) from aura_private.square_hunt_claims where week=w and player_id=uid),'[]'::jsonb),
 'total',(select count(*) from aura_private.square_hunt_claims h join public.profiles p on p.id=h.player_id and p.is_member where h.week=w),
 'goal',greatest(3,(select count(*)*3 from public.aura_citizens c join public.profiles p on p.id=c.user_id and p.is_member)),
 'members',coalesce((select jsonb_agg(to_jsonb(t) order by t.tokens desc,t.name) from (select p.username as name,count(*) as tokens from aura_private.square_hunt_claims h join public.profiles p on p.id=h.player_id and p.is_member where h.week=w group by p.id,p.username) t),'[]'::jsonb)
 ) into result;
 return result;
end $function$
;
select aura_private.tick_word_quest();
commit;

