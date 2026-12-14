create or replace function public.get_comeback_quests() returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); w date:=date_trunc('week',timezone('America/Chicago',now()))::date; start_at timestamp; opening numeric; a int; b int; c int; d int; keys text[]; result jsonb;
begin
 if u is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 start_at:=(w::timestamp at time zone 'America/Chicago') at time zone 'UTC';
 select balance_after into opening from public.aura_ledger where user_id=u and created_at<start_at order by created_at desc,id desc limit 1;
 if not found then select balance_after-amount into opening from public.aura_ledger where user_id=u order by created_at,id limit 1; end if;
 if opening is null then select aura into opening from public.profiles where id=u; end if;
 if opening>100 then return jsonb_build_object('eligible',false,'quests','[]'::jsonb); end if;
 select count(*) into a from public.posts where user_id=u and visibility='public' and created_at>=start_at and aura>=50;
 select count(distinct p.user_id) into b from public.votes v join public.posts p on p.id=v.post_id where v.voter_id=u and v.value>=5 and v.created_at>=start_at and exists(select 1 from public.friendships f where f.status='accepted' and ((f.requester_id=u and f.addressee_id=p.user_id) or (f.addressee_id=u and f.requester_id=p.user_id))) and p.callout_sentiment is null;
 select coalesce(max(k),0) into c from (select count(*)::int k from generate_series(0,4) i cross join (select distinct ((created_at at time zone 'UTC') at time zone 'America/Chicago')::date as check_date from public.aura_ledger where user_id=u and type='checkin' and created_at>=start_at) days where check_date between w+i and w+i+2 group by i) s;
 select count(*) into d from public.votes where voter_id=u and created_at>=start_at and value<>0;
 select coalesce(array_agg(quest_key),array[]::text[]) into keys from public.quest_claims where user_id=u and period_start=w;
 select jsonb_agg(jsonb_build_object('key',k,'title',t,'description',descr,'reward',10,'progress',least(prog,target),'target',target,'completed',prog>=target,'claimed',k=any(keys)) order by ord) into result from (values
 (1,'comeback_post','Make a hit','Get a public post to 50 Aura this week',a,1),
 (2,'comeback_friends','Support friends','Give +5 or more on posts by three different friends',b,3),
 (3,'comeback_checkin','Keep showing up','Check in on three consecutive days this week',c,3),
 (4,'comeback_votes','Join the conversation','Vote on five different posts this week',d,5),
 (5,'comeback_bonus','Complete the set','Claim all four comeback quest rewards',(select count(*)::int from unnest(keys) k where k in ('comeback_post','comeback_friends','comeback_checkin','comeback_votes')),4)
 ) q(ord,k,t,descr,prog,target);
 return jsonb_build_object('eligible',true,'week_start',w,'quests',result);
end;$$;
create or replace function public.claim_comeback_quest(p_quest_key text) returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); s jsonb; q jsonb; bal numeric;
begin
 if u is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 perform 1 from public.profiles where id=u for update;
 s:=public.get_comeback_quests();
 select value into q from jsonb_array_elements(s->'quests') where value->>'key'=p_quest_key;
 if q is null or not coalesce((q->>'completed')::boolean,false) or coalesce((q->>'claimed')::boolean,false) then raise exception 'Quest unavailable or already claimed'; end if;
 insert into public.quest_claims(user_id,quest_key,period_start,reward) values(u,p_quest_key,(s->>'week_start')::date,10);
 bal:=public.apply_aura_delta_internal(u,10,'quest_reward','Comeback quest: '||(q->>'title'));
 return jsonb_build_object('reward',10,'balance_after',bal);
end;$$;
revoke all on function public.get_comeback_quests(),public.claim_comeback_quest(text) from public,anon;
grant execute on function public.get_comeback_quests(),public.claim_comeback_quest(text) to authenticated;