begin;
create schema if not exists aura_private;
revoke all on schema aura_private from public, anon, authenticated;
create table aura_private.word_bank(word text primary key check(word ~ '^[a-z]{5}$'));
create table aura_private.word_rounds(
  day date primary key, answer text not null references aura_private.word_bank(word),
  status text not null default 'open' check(status in ('open','tiebreak','settled')),
  prize_reserved numeric not null default 0 check(prize_reserved in (0,20)),
  prize_paid numeric not null default 0 check(prize_paid in (0,20)),
  winner_id uuid references public.profiles(id) on delete set null, settled_at timestamptz,
  tie_ids uuid[] not null default '{}', tie_moves jsonb not null default '{}',
  tie_round integer not null default 0, tie_deadline timestamptz
);
create table aura_private.word_attempts(
  day date not null references aura_private.word_rounds(day) on delete cascade,
  player_id uuid not null references public.profiles(id) on delete cascade,
  started_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz, solved boolean not null default false,
  guess_count integer not null default 0 check(guess_count between 0 and 6),
  guesses jsonb not null default '[]',
  primary key(day,player_id)
);
create index word_attempts_player_idx on aura_private.word_attempts(player_id,day);
create index word_rounds_winner_idx on aura_private.word_rounds(winner_id) where winner_id is not null;
alter table aura_private.word_bank enable row level security;
alter table aura_private.word_rounds enable row level security;
alter table aura_private.word_attempts enable row level security;
revoke all on all tables in schema aura_private from public, anon, authenticated;
insert into aura_private.word_bank(word)
select distinct w from unnest(string_to_array('aback abase abate abbey abide abode about above abuse abyss acorn actor adapt adept admit adobe adopt adore adult after again agent agile aging agony agree aisle alarm album alert algae alien align alike alive alley allow alone along alter amber ample angel anger angle angry ankle apple apply apron arena argue arise armor aroma array arrow aside asset atlas attic audio audit avoid awake award aware awful bacon badge badly baker balmy basic basin batch beach beard beast began begin being below bench berry birth black blade blame bland blank blast blaze bleak blend bless blind blink bliss block blood bloom blown board boast bonus booth bound brain brake brand brass brave bread break breed brick bride brief bring brisk broad broke brown brush build bunch bunny burst cable cabin camel candy canoe caper cargo carry carve catch cause cedar cello chalk chant chaos charm chart chase cheap check cheek cheer chess chest chief child chill choir chose cider civic claim class clean clear clerk cliff climb clock close cloth cloud clown coach coast cobra cocoa colon color comet coral couch could count court cover crack craft crane crash crawl crazy cream creek crest crime crisp cross crowd crown crude crush curly curve cycle daily dairy dance dealt death debut decay decor decoy delay delta dense depth diner dirty ditch diver dizzy dodge donor doubt dozen draft drain drama drank dream dress drift drill drink drive drone drown dusty dwarf eager eagle early earth ebony eight elbow elder elect elite email empty enact endow enemy enjoy enter entry equal error essay evade event every exact extra fable facet faint fairy faith false fancy fatal feast fence fetch fever fiber field fiery fifth fight final first flame flash fleet flesh fling float flock flood floor flora flour flown fluid flush focus force forge forth forty forum found frame frank fraud fresh fried front frost fruit fully funny fuzzy gamer gamma gauge gecko genie ghost giant given gland glare glass glaze gleam glide globe gloom glory glove grace grade grain grand grant grape graph grasp grass grave great green greet grief grill grind group grove grown guard guess guest guide guild guilt habit hairy halve happy harsh haste hatch haunt haven hazel heart heavy hedge hello hence herb? hinge hippo hobby honey honor horse hotel house human humid humor hyena ideal image imply inbox index indoor inert infer inner input irate irony issue ivory jelly jewel joint joker jolly judge juice juicy jumbo juror kayak kneel knife knock known label labor laden lance large laser later laugh layer learn lease least leave legal lemon level light lilac limit linen liner lipid liver llama lobby local lodge logic loose lotus lover loyal lucid lunar lunch lunge lyric magic major maker mango manor maple march marry marsh mason match medal media melon mercy merge merry metal meter might miner minor minus model modem money month moral motor motto mount mourn mouse mouth movie muddy mulch mural music naive nanny nasty naval nerve never newly night ninja noble noise north novel nurse oasis occur ocean offer often olive omega onion onset opera orbit order organ other otter ounce outer owner oxide ozone panel panic paper party pasta paste patch patio pause peach pearl pedal penny petal phase phone photo piano piece pilot pinch pitch pizza place plaid plain plane plank plant plate plaza pleat plume plush point polar porch posed pouch pound power press price pride prime print prior prize probe proof proud prune pulse punch pupil puppy purse queen query quest queue quick quiet quilt quite quota quote radar radio rainy rally ranch range rapid razor reach react ready realm rebel refer reign relax relay renew repay reply resin retro retry rhyme rider ridge rifle right rigid rinse rival river roast robin robot rocky rogue roomy roots rough round route royal rugby rumor rural sadly safer salad salsa salty satin sauce sauna scale scare scarf scene scent scope score scout scrap screw sense serve seven shade shady shake shall shame shape share shark sharp shawl shear sheep sheer sheet shelf shell shift shine shiny shirt shock shoot shore short shout shown shrub shrug siege sight sigma silky silly since skate skill skull slate slave sleek sleep slice slide slope small smart smash smell smile smoke snail snake snowy solar solid solve sonar sonic sorry sound south space spare spark spat? speak speed spell spend spice spicy spill spine split spoil spoon sport spray squad stack staff stage stain stair stake stale stamp stand stare stark start state steak steam steel steep steer stem? stick still stock stone stool storm story stove strap straw stray strip stuck study stuff style sugar suite sunny super surge sushi swamp swear sweat sweep sweet swift swing swirl sword syrup table taboo tactic? taken tango taste tasty teach tempo tempt tennis? tenth thank theft their theme there these thick thief thing think third thorn those three threw throw thumb tiger tight timer timid tired titan title toast today token tonal tonic tooth topic torch total touch tough tower toxin trace track trade trail train trait tramp trash treat trend trial tribe trick trout truck truly trump trunk trust truth tulip tutor twist uncle under undue union unite unity until upper upset urban usage usher usual utter vague valid value valve vapor vault vegan venom venue verse video vigil vinyl viola viral virus visit vital vivid vocal vodka voice voter vowel wagon waist waive waltz watch water weary weave wedge weird whale wheat wheel where which while white whole whose widen width windy witch woman women words world worry worse worst worth would wound woven wrath wreck wrest write wrong yacht yearn yeast yield young youth zebra zonal', ' ')) w where w ~ '^[a-z]{5}$';

-- The existing Aura ledger applies tax to earnings above 1000 unless exempt.
-- A pool-funded competition prize pays exactly 20, like existing game winnings.
CREATE OR REPLACE FUNCTION public.apply_aura_delta_internal(p_user_id uuid, p_delta numeric, p_type text, p_description text)
 RETURNS numeric
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_current numeric;
  v_new numeric;
  v_applied numeric;
  v_above_threshold numeric;
  v_pool_add numeric := 0;
begin
  select aura into v_current
  from public.profiles
  where id = p_user_id
  for update;

  if not found then
    raise exception 'profile not found';
  end if;

  v_applied := p_delta;

  if p_delta > 0
     and p_type not in (
       'vote_cost','profile_vote_cost','false_callout','admin_correction',
       'migration_reconcile','christmas_gift_received','game_winnings','game_refund','daily_word_prize'
     )
  then
    if coalesce(v_current,0) >= 1000 then
      v_applied := round((p_delta * 0.75)::numeric,1);
      v_pool_add := round((p_delta - v_applied)::numeric,1);
    elsif coalesce(v_current,0) + p_delta > 1000 then
      v_above_threshold := (coalesce(v_current,0) + p_delta) - 1000;
      v_applied := round(((1000 - coalesce(v_current,0)) + (v_above_threshold * 0.75))::numeric,1);
      v_pool_add := round((p_delta - v_applied)::numeric,1);
    end if;
  end if;

  v_applied := round(v_applied::numeric,1);
  v_new := round((coalesce(v_current,0) + v_applied)::numeric,1);

  update public.profiles
  set aura = v_new,
      aura_all_time = greatest(coalesce(aura_all_time,0),v_new)
  where id = p_user_id;

  if v_pool_add > 0 then
    update public.tax_bucket
    set amount = round((coalesce(amount,0) + v_pool_add)::numeric,1)
    where id = 1;
  end if;

  insert into public.aura_ledger(user_id,amount,type,description,balance_after)
  values (p_user_id,v_applied,p_type,p_description,v_new);

  return v_new;
end;
$function$
;
create function aura_private.word_day() returns date language sql stable set search_path='' as $$
 select ((now() at time zone 'America/Chicago') - interval '5 hours')::date
$$;

-- Two-pass marking prevents repeated letters from being credited twice.
create function aura_private.word_marks(secret text, guess text) returns integer[]
language plpgsql immutable strict set search_path='' as $$
declare marks integer[]:=array[0,0,0,0,0]; pool text[]:=string_to_array(secret,null); i integer; j integer;
begin
 for i in 1..5 loop
   if substr(secret,i,1)=substr(guess,i,1) then marks[i]:=2; pool[i]:=null; end if;
 end loop;
 for i in 1..5 loop
   if marks[i]=0 then
     for j in 1..5 loop
       if pool[j]=substr(guess,i,1) then marks[i]:=1; pool[j]:=null; exit; end if;
     end loop;
   end if;
 end loop;
 return marks;
end $$;

create function aura_private.finish_word_round(d date, winner uuid) returns void language plpgsql set search_path='' as $$
declare r aura_private.word_rounds; pay numeric:=0;
begin
 select * into r from aura_private.word_rounds where day=d for update;
 if not found or r.status='settled' then return; end if;
 if winner is not null and exists(select 1 from public.profiles where id=winner and is_member) then
   if r.prize_reserved=20 then
     perform public.apply_aura_delta_internal(winner,20,'daily_word_prize','Daily Aura Word Quest champion');
     pay:=20;
   end if;
 else
   winner:=null;
   if r.prize_reserved>0 then update public.tax_bucket set amount=amount+r.prize_reserved where id=1; end if;
 end if;
 update aura_private.word_rounds set status='settled',winner_id=winner,prize_paid=pay,prize_reserved=0,settled_at=now(),tie_moves='{}',tie_ids='{}',tie_deadline=null where day=d;
end $$;

-- All tied players submit sealed simultaneous choices. Two signs eliminate
-- the losing sign; one or all three signs replay. Nonresponders forfeit after
-- 24 hours; if nobody responds the reserved prize returns to the pool.
create function aura_private.resolve_word_tie(d date) returns void language plpgsql set search_path='' as $$
declare r aura_private.word_rounds; responders uuid[]; survivors uuid[]; signs text[]; winning_sign text;
begin
 select * into r from aura_private.word_rounds where day=d for update;
 if not found or r.status<>'tiebreak' then return; end if;
 select coalesce(array_agg(i order by i),'{}') into responders from unnest(r.tie_ids) i where r.tie_moves ? i::text and exists(select 1 from public.profiles p where p.id=i and p.is_member);
 if cardinality(responders)<cardinality(r.tie_ids) and now()<r.tie_deadline then return; end if;
 if cardinality(responders)=0 then perform aura_private.finish_word_round(d,null); return; end if;
 if cardinality(responders)=1 then perform aura_private.finish_word_round(d,responders[1]); return; end if;
 select array_agg(distinct r.tie_moves->>i::text) into signs from unnest(responders) i;
 if cardinality(signs)=2 then
   winning_sign:=case when signs @> array['rock','scissors'] then 'rock' when signs @> array['scissors','paper'] then 'scissors' else 'paper' end;
   select array_agg(i order by i) into survivors from unnest(responders) i where r.tie_moves->>i::text=winning_sign;
 else survivors:=responders;
 end if;
 if cardinality(survivors)=1 then perform aura_private.finish_word_round(d,survivors[1]); return; end if;
 update aura_private.word_rounds set tie_ids=survivors,tie_moves='{}',tie_round=tie_round+1,tie_deadline=now()+interval '24 hours' where day=d;
end $$;

-- Only this server-side transaction chooses the answer and settles prizes.
-- The pool is locked and debited once, including during a multi-day tiebreak.
create function aura_private.tick_word_quest() returns void language plpgsql set search_path='' as $$
declare d date:=aura_private.word_day(); r record; contenders uuid[]; word text; funds numeric;
begin
 perform pg_advisory_xact_lock(892614301);
 for r in select day from aura_private.word_rounds where status='tiebreak' and tie_deadline<=now() order by day loop
   perform aura_private.resolve_word_tie(r.day);
 end loop;
 for r in select day from aura_private.word_rounds where status='open' and day<d order by day for update loop
   select coalesce(array_agg(a.player_id order by a.player_id),'{}') into contenders
   from aura_private.word_attempts a join public.profiles p on p.id=a.player_id and p.is_member
   where a.day=r.day and a.solved and a.guess_count=(
     select min(b.guess_count) from aura_private.word_attempts b join public.profiles bp on bp.id=b.player_id and bp.is_member where b.day=r.day and b.solved
   );
   if cardinality(contenders)>0 then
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
 -- Keep the permanent result/leaderboard but discard old letter-by-letter data.
 update aura_private.word_attempts set guesses='[]' where day<d-45 and guesses<>'[]'::jsonb;
end $$;

create function public.aura_word_state() returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); d date; mine aura_private.word_attempts; result jsonb;
begin
 if uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 perform aura_private.tick_word_quest(); d:=aura_private.word_day();
 select * into mine from aura_private.word_attempts where player_id=uid and day=d;
 select jsonb_build_object(
   'day',d,'resets_at',((d+1)::timestamp+interval '5 hours') at time zone 'America/Chicago',
   'attempt',case when mine.player_id is null then null else jsonb_build_object('guesses',mine.guesses,'guess_count',mine.guess_count,'solved',mine.solved,'finished',mine.finished_at is not null) end,
   'today',coalesce((select jsonb_agg(jsonb_build_object('id',a.player_id,'name',p.username,'guesses',a.guess_count) order by a.guess_count,a.finished_at,a.player_id) from aura_private.word_attempts a join public.profiles p on p.id=a.player_id and p.is_member where a.day=d and a.solved),'[]'::jsonb),
   'ties',coalesce((select jsonb_agg(jsonb_build_object('day',r.day,'round',r.tie_round,'deadline',r.tie_deadline,'players',cardinality(r.tie_ids),'submitted',(select count(*) from jsonb_object_keys(r.tie_moves)),'mine',r.tie_moves->>uid::text,'prize',r.prize_reserved) order by r.day) from aura_private.word_rounds r where r.status='tiebreak' and uid=any(r.tie_ids)),'[]'::jsonb),
   'history',coalesce((select jsonb_agg(to_jsonb(h) order by h.day desc) from (select r.day,r.answer,r.status,p.username as winner,r.prize_paid as prize from aura_private.word_rounds r left join public.profiles p on p.id=r.winner_id where r.day<d order by r.day desc limit 45) h),'[]'::jsonb),
   'leaders',coalesce((select jsonb_agg(to_jsonb(l) order by l.trophies desc,l.solved desc,l.name) from (select p.id,p.username as name,(select count(*) from aura_private.word_rounds r where r.winner_id=p.id and r.status='settled') trophies,(select count(*) from aura_private.word_attempts a where a.player_id=p.id and a.solved) solved from public.profiles p where p.is_member and exists(select 1 from aura_private.word_attempts a where a.player_id=p.id)) l),'[]'::jsonb)
 ) into result;
 return result;
end $$;

create function public.start_aura_word(p_day date) returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 perform aura_private.tick_word_quest();
 if p_day is distinct from aura_private.word_day() then raise exception 'New daily puzzle is available. Refresh.'; end if;
 insert into aura_private.word_attempts(day,player_id) values(p_day,uid) on conflict do nothing;
end $$;

create function public.guess_aura_word(p_day date,p_guess text) returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); a aura_private.word_attempts; secret text; guess text:=lower(trim(p_guess)); matched boolean;
begin
 if uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 if guess is null or guess !~ '^[a-z]{5}$' then raise exception 'Enter exactly five letters'; end if;
 perform aura_private.tick_word_quest();
 if p_day is distinct from aura_private.word_day() then raise exception 'New daily puzzle is available. Refresh.'; end if;
 select answer into secret from aura_private.word_rounds where day=p_day and status='open' for share;
 if not found then raise exception 'Puzzle closed'; end if;
 select * into a from aura_private.word_attempts where day=p_day and player_id=uid for update;
 if not found or a.finished_at is not null or a.guess_count>=6 then raise exception 'Puzzle not started or already completed'; end if;
 if exists(select 1 from jsonb_array_elements(a.guesses) g where g->>'word'=guess) then raise exception 'You already tried that word'; end if;
 matched:=guess=secret;
 update aura_private.word_attempts set guesses=guesses||jsonb_build_array(jsonb_build_object('word',guess,'marks',to_jsonb(aura_private.word_marks(secret,guess)))),guess_count=guess_count+1,solved=matched,
 finished_at=case when matched or guess_count=5 then clock_timestamp() else null end where day=p_day and player_id=uid;
end $$;

create function public.play_aura_word_tie(p_day date,p_round integer,p_move text) returns void language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid(); r aura_private.word_rounds;
begin
 if uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 if p_move is null or p_move not in ('rock','paper','scissors') then raise exception 'Choose rock, paper or scissors'; end if;
 perform aura_private.tick_word_quest();
 select * into r from aura_private.word_rounds where day=p_day for update;
 if not found or r.status<>'tiebreak' or r.tie_round<>p_round or not uid=any(r.tie_ids) or now()>=r.tie_deadline then raise exception 'This round is no longer available'; end if;
 if r.tie_moves ? uid::text then raise exception 'Your move is already locked'; end if;
 update aura_private.word_rounds set tie_moves=tie_moves||jsonb_build_object(uid::text,p_move) where day=p_day;
 perform aura_private.resolve_word_tie(p_day);
end $$;

create function public.aura_word_trophy(p_player_id uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 return jsonb_build_object('wins',(select count(*) from aura_private.word_rounds where status='settled' and winner_id=p_player_id),
 'solved',(select count(*) from aura_private.word_attempts where player_id=p_player_id and solved),
 'played',(select count(*) from aura_private.word_attempts where player_id=p_player_id and guess_count>0),
 'history',coalesce((select jsonb_agg(to_jsonb(w) order by w.day desc) from (select day,answer,prize_paid as prize from aura_private.word_rounds where status='settled' and winner_id=p_player_id order by day desc limit 45) w),'[]'::jsonb));
end $$;

revoke all on all functions in schema aura_private from public, anon, authenticated;
revoke all on function public.aura_word_state(),public.start_aura_word(date),public.guess_aura_word(date,text),public.play_aura_word_tie(date,integer,text),public.aura_word_trophy(uuid) from public,anon,authenticated;
grant execute on function public.aura_word_state(),public.start_aura_word(date),public.guess_aura_word(date,text),public.play_aura_word_tie(date,integer,text),public.aura_word_trophy(uuid) to authenticated;
-- Hourly UTC handles the precise 05:00 Central boundary in both CST and CDT.
select cron.schedule('aura-word-quest-hourly','0 * * * *','select aura_private.tick_word_quest();');
commit;
