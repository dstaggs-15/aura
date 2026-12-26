-- Wisp media remains ephemeral. Vote events and ledger entries are durable
-- economy records, with the same cost/tax/anti-glaze rules as normal posts.
alter table public.wisps add column aura numeric not null default 0;

create table public.wisp_votes (
  wisp_id uuid not null references public.wisps(id) on delete cascade,
  voter_id uuid not null references public.profiles(id) on delete cascade,
  value integer not null check(value between -100 and 100 and value <> 0),
  created_at timestamptz not null default now(),
  primary key(wisp_id,voter_id)
);
create index wisp_votes_voter_idx on public.wisp_votes(voter_id);
alter table public.wisp_votes enable row level security;
revoke all on public.wisp_votes from public,anon,authenticated;
grant select on public.wisp_votes to authenticated;
grant all on public.wisp_votes to service_role;
create policy wisp_votes_member_read on public.wisp_votes for select to authenticated using (
  (select public.is_aura_member()) and exists (
    select 1 from public.wisps w where w.id=wisp_id
  )
);

alter table public.vote_events add column wisp_id uuid;
alter table public.vote_events drop constraint vote_events_source_type_check;
alter table public.vote_events add constraint vote_events_source_type_check
  check(source_type in ('post','profile','penalty','square_story','wisp'));
alter table public.vote_events add constraint vote_events_wisp_id_check
  check(source_type<>'wisp' or wisp_id is not null);
-- Deliberately no foreign key: a Wisp's expiry/deletion must not erase activity
-- from the rolling anti-glaze window (or a permanent Aura ledger entry).
comment on column public.vote_events.wisp_id is 'Durable identifier of a Wisp vote, retained when media expires.';

create schema if not exists wisp_private;
revoke all on schema wisp_private from public,anon,authenticated;
grant usage on schema wisp_private to authenticated;

create function wisp_private.cast_vote(p_wisp_id uuid,p_value integer)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  v_uid uuid := auth.uid();
  w public.wisps;
  v_old integer:=0;
  v_old_created timestamptz;
  v_delta numeric;
  v_cost_delta numeric;
  v_voter_aura numeric;
  v_target_balance numeric;
  v_target_aura numeric;
  v_tax numeric:=0;
  v_score numeric;
  v_big_count integer;
begin
  if v_uid is null or not public.is_aura_member() then raise exception 'Not authorized'; end if;
  if p_value is null or p_value not between -100 and 100 or p_value=0 then
    raise exception 'Vote must be a non-zero integer from -100 to 100';
  end if;
  -- The normal-post and profile routes use the same lock. One voter cannot
  -- race the rolling anti-glaze check across devices or content types.
  perform pg_advisory_xact_lock(hashtextextended('aura-vote:'||v_uid::text,0));
  select * into w from public.wisps where id=p_wisp_id for update;
  if not found or w.state<>'ready' or (w.starred_at is null and w.expires_at<=now()) then
    raise exception 'This Wisp is no longer available';
  end if;
  if w.user_id=v_uid then raise exception 'You cannot vote on your own Wisp'; end if;
  if not exists(select 1 from public.profiles where id=w.user_id and is_member) then raise exception 'Wisp owner is no longer a member'; end if;
  select value,created_at into v_old,v_old_created from public.wisp_votes
    where wisp_id=p_wisp_id and voter_id=v_uid for update;
  if not found then v_old:=0; end if;
  if v_old=p_value then
    return jsonb_build_object('ok',true,'unchanged',true,'value',v_old,'wisp_aura',w.aura,'created_at',v_old_created);
  end if;
  if v_old_created is not null and v_old_created<=now()-interval '24 hours' then
    raise exception 'This vote is permanent after 24 hours.';
  end if;

  if abs(p_value)>=50 then
    select count(*) into v_big_count from public.vote_events
      where voter_id=v_uid and target_user_id=w.user_id and abs(new_value)>=50
        and source_type in ('post','profile','wisp') and created_at>now()-interval '24 hours';
    if v_big_count>=2 then
      v_voter_aura:=public.apply_aura_delta_internal(v_uid,-50,'anti_glaze','Too many large votes to the same person in 24h');
      insert into public.vote_events(voter_id,target_user_id,wisp_id,source_type,old_value,new_value,delta)
        values(v_uid,w.user_id,p_wisp_id,'penalty',v_old,v_old,-50);
      return jsonb_build_object('ok',false,'reason','anti_glaze','penalty',-50,'voter_aura',v_voter_aura);
    end if;
  end if;

  if v_old=0 then
    insert into public.wisp_votes(wisp_id,voter_id,value) values(p_wisp_id,v_uid,p_value)
      returning created_at into v_old_created;
  else
    update public.wisp_votes set value=p_value where wisp_id=p_wisp_id and voter_id=v_uid;
  end if;
  v_delta:=p_value-v_old;
  v_cost_delta:=public.vote_cost(p_value)-public.vote_cost(v_old);
  if v_cost_delta<>0 then
    v_voter_aura:=public.apply_aura_delta_internal(v_uid,-v_cost_delta,'vote_cost',
      case when v_cost_delta>0 then 'Wisp vote power cost' else 'Wisp vote power refund' end);
  else select aura into v_voter_aura from public.profiles where id=v_uid;
  end if;
  update public.wisps set aura=round((aura+v_delta)::numeric,1)
    where id=p_wisp_id returning aura into v_score;
  select aura into v_target_balance from public.profiles where id=w.user_id for update;
  if v_delta>0 and v_target_balance<0 then
    v_tax:=round((v_delta*public.clown_tax_rate(v_target_balance))::numeric,1);
    update public.tax_bucket set amount=round((coalesce(amount,0)+v_tax)::numeric,1) where id=1;
  end if;
  -- apply_aura_delta_internal also applies the existing 25% redistribution
  -- above 1,000 Aura and writes the immutable ledger entry.
  v_target_aura:=public.apply_aura_delta_internal(w.user_id,v_delta-v_tax,'wisp_vote',
    case when p_value>0 then '+' else '' end||p_value::text||' vote on your Wisp');
  insert into public.vote_events(voter_id,target_user_id,wisp_id,source_type,old_value,new_value,delta)
    values(v_uid,w.user_id,p_wisp_id,'wisp',v_old,p_value,v_delta);
  return jsonb_build_object('ok',true,'value',p_value,'wisp_aura',v_score,
    'wisp_delta',v_delta,'created_at',v_old_created,'voter_aura',v_voter_aura,
    'target_aura',v_target_aura,'tax',v_tax);
end $$;
revoke all on function wisp_private.cast_vote(uuid,integer) from public,anon,authenticated;
grant execute on function wisp_private.cast_vote(uuid,integer) to authenticated;

create function public.cast_wisp_vote(p_wisp_id uuid,p_value integer)
returns jsonb language sql security invoker set search_path='' as $$
  select wisp_private.cast_vote(p_wisp_id,p_value)
$$;
revoke all on function public.cast_wisp_vote(uuid,integer) from public,anon,authenticated;
grant execute on function public.cast_wisp_vote(uuid,integer) to authenticated;

-- Extend the existing economy routes without changing their other rules.
CREATE OR REPLACE FUNCTION public.cast_post_vote(p_post_id bigint, p_value integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_primary_target uuid;
  v_sentiment text;
  v_old integer := 0;
  v_gain numeric;
  v_old_cost numeric;
  v_new_cost numeric;
  v_cost_delta numeric;
  v_new_voter numeric;
  v_big_count integer := 0;
  v_new_post_aura numeric;
  v_old_penalty numeric := 0;
  v_new_penalty numeric := 0;
  v_penalty_delta numeric := 0;

  v_callout_count integer := 0;
  v_target_rec record;
  v_target_balance numeric;
  v_target_delta numeric;
  v_target_net numeric;
  v_target_tax numeric;
  v_remaining numeric;
  v_idx integer := 0;

  v_tag_count integer := 0;
  v_tag record;
  v_tag_delta numeric;
  v_tag_balance numeric;
  v_tag_tax numeric;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  perform pg_advisory_xact_lock(hashtextextended('aura-vote:'||v_uid::text,0));

  if p_value = 0 or abs(p_value) > 100 then
    raise exception 'vote must be a non-zero integer from -100 to 100';
  end if;

  if not exists(select 1 from public.posts p where p.id=p_post_id and (p.visibility='public' or p.user_id=v_uid or exists(select 1 from public.friendships f where f.status='accepted' and ((f.requester_id=v_uid and f.addressee_id=p.user_id) or (f.addressee_id=v_uid and f.requester_id=p.user_id))))) then raise exception 'post not found'; end if;
  select user_id, callout_target_id, callout_sentiment, coalesce(callout_penalty,0)
    into v_owner, v_primary_target, v_sentiment, v_old_penalty
  from public.posts
  where id = p_post_id
  for update;

  if not found then raise exception 'post not found'; end if;
  if v_owner = v_uid then raise exception 'cannot vote on your own post'; end if;

  if v_sentiment is not null then
    select count(*) into v_callout_count
    from public.post_callout_targets
    where post_id = p_post_id
      and user_id <> v_owner;

    if v_callout_count = 0 and v_primary_target is not null then
      v_callout_count := 1;
    end if;

    if v_callout_count = 0 then
      raise exception 'callout has no targets';
    end if;

    if exists(
      select 1 from public.post_callout_targets
      where post_id = p_post_id and user_id = v_uid
    ) or (
      not exists(select 1 from public.post_callout_targets where post_id=p_post_id)
      and v_primary_target = v_uid
    ) then
      raise exception 'cannot vote on a callout about yourself';
    end if;
  end if;

  select value into v_old
  from public.votes
  where voter_id = v_uid and post_id = p_post_id
  for update;

  if not found then v_old := 0; end if;
  if v_old = p_value then
    return jsonb_build_object('ok', true, 'unchanged', true);
  end if;

  if abs(p_value) >= 50 then
    if v_sentiment is not null then
      select coalesce(max(cnt),0) into v_big_count
      from (
        select ve.target_user_id, count(*) cnt
        from public.vote_events ve
        where ve.voter_id = v_uid
          and ve.target_user_id in (
            select user_id from public.post_callout_targets where post_id = p_post_id
            union
            select v_primary_target
            where v_primary_target is not null
              and not exists(select 1 from public.post_callout_targets where post_id=p_post_id)
          )
          and abs(ve.new_value) >= 50
          and ve.source_type in ('post','profile','wisp')
          and ve.created_at > now() - interval '24 hours'
        group by ve.target_user_id
      ) x;
    else
      select count(*) into v_big_count
      from public.vote_events
      where voter_id = v_uid
        and target_user_id = v_owner
        and abs(new_value) >= 50
        and source_type in ('post','profile','wisp')
        and created_at > now() - interval '24 hours';
    end if;

    if v_big_count >= 2 then
      v_new_voter := public.apply_aura_delta_internal(
        v_uid, -50, 'anti_glaze', 'Too many large votes to the same person in 24h'
      );

      insert into public.vote_events(voter_id,target_user_id,post_id,source_type,old_value,new_value,delta)
      values(v_uid,coalesce(v_primary_target,v_owner),p_post_id,'penalty',v_old,v_old,-50);

      return jsonb_build_object('ok',false,'reason','anti_glaze','penalty',-50,'voter_aura',v_new_voter);
    end if;
  end if;

  if v_old = 0 then
    insert into public.votes(voter_id,post_id,value) values(v_uid,p_post_id,p_value);
  else
    update public.votes set value=p_value where voter_id=v_uid and post_id=p_post_id;
  end if;

  v_gain := p_value - v_old;
  v_old_cost := public.vote_cost(v_old);
  v_new_cost := public.vote_cost(p_value);
  v_cost_delta := v_new_cost - v_old_cost;

  if v_cost_delta <> 0 then
    v_new_voter := public.apply_aura_delta_internal(
      v_uid, -v_cost_delta, 'vote_cost',
      case when v_cost_delta > 0 then 'Vote power cost' else 'Vote power refund' end
    );
  else
    select aura into v_new_voter from public.profiles where id=v_uid;
  end if;

  update public.posts
  set aura = round((coalesce(aura,0) + v_gain)::numeric,1)
  where id = p_post_id
  returning aura into v_new_post_aura;

  if v_sentiment is not null then
    v_remaining := v_gain;
    v_idx := 0;

    for v_target_rec in
      select user_id as id
      from public.post_callout_targets
      where post_id = p_post_id and user_id <> v_owner
      group by user_id
      order by user_id
    loop
      v_idx := v_idx + 1;
      if v_idx = v_callout_count then
        v_target_delta := v_remaining;
      else
        v_target_delta := round((v_gain / v_callout_count)::numeric,1);
        v_remaining := round((v_remaining - v_target_delta)::numeric,1);
      end if;

      select aura into v_target_balance from public.profiles where id=v_target_rec.id for update;
      v_target_tax := 0;
      v_target_net := v_target_delta;

      if v_target_delta > 0 and v_target_balance < 0 then
        v_target_tax := round((v_target_delta * public.clown_tax_rate(v_target_balance))::numeric,1);
        v_target_net := v_target_delta - v_target_tax;
        update public.tax_bucket
        set amount = round((coalesce(amount,0) + v_target_tax)::numeric,1)
        where id = 1;
      end if;

      perform public.apply_aura_delta_internal(
        v_target_rec.id,
        v_target_net,
        'callout_vote',
        case when p_value > 0 then '+' else '' end || p_value::text || ' vote on a callout about you'
      );

      insert into public.vote_events(voter_id,target_user_id,post_id,source_type,old_value,new_value,delta)
      values(v_uid,v_target_rec.id,p_post_id,'post',v_old,p_value,v_gain);
    end loop;

    if v_idx = 0 and v_primary_target is not null then
      select aura into v_target_balance from public.profiles where id=v_primary_target for update;
      v_target_tax := 0;
      v_target_net := v_gain;

      if v_gain > 0 and v_target_balance < 0 then
        v_target_tax := round((v_gain * public.clown_tax_rate(v_target_balance))::numeric,1);
        v_target_net := v_gain - v_target_tax;
        update public.tax_bucket
        set amount = round((coalesce(amount,0) + v_target_tax)::numeric,1)
        where id = 1;
      end if;

      perform public.apply_aura_delta_internal(
        v_primary_target,
        v_target_net,
        'callout_vote',
        case when p_value > 0 then '+' else '' end || p_value::text || ' vote on a callout about you'
      );

      insert into public.vote_events(voter_id,target_user_id,post_id,source_type,old_value,new_value,delta)
      values(v_uid,v_primary_target,p_post_id,'post',v_old,p_value,v_gain);
    end if;

    v_new_penalty := case
      when v_sentiment = 'bad' then greatest(v_new_post_aura,0)
      when v_sentiment = 'good' then greatest(-v_new_post_aura,0)
      else 0
    end;

    v_penalty_delta := v_new_penalty - v_old_penalty;

    if v_penalty_delta <> 0 then
      perform public.apply_aura_delta_internal(
        v_owner,
        -v_penalty_delta,
        'false_callout',
        case
          when v_penalty_delta > 0 then 'Callout voters disagreed with your accusation'
          else 'Callout disagreement penalty adjusted'
        end
      );
    end if;

    update public.posts set callout_penalty=v_new_penalty where id=p_post_id;
  else
    select aura into v_target_balance from public.profiles where id=v_owner for update;
    v_target_net := v_gain;
    v_target_tax := 0;

    if v_gain > 0 and v_target_balance < 0 then
      v_target_tax := round((v_gain * public.clown_tax_rate(v_target_balance))::numeric,1);
      v_target_net := v_gain - v_target_tax;
      update public.tax_bucket
      set amount=round((coalesce(amount,0)+v_target_tax)::numeric,1)
      where id=1;
    end if;

    perform public.apply_aura_delta_internal(
      v_owner,
      v_target_net,
      'post_vote',
      case when p_value > 0 then '+' else '' end || p_value::text || ' vote on your post'
    );

    select count(*) into v_tag_count
    from public.post_tags where post_id=p_post_id and tagged_user_id<>v_owner;

    if v_tag_count>0 and v_gain<>0 then
      v_tag_delta:=round(((v_gain*0.50)/v_tag_count)::numeric,1);
      for v_tag in
        select tagged_user_id from public.post_tags
        where post_id=p_post_id and tagged_user_id<>v_owner
      loop
        select aura into v_tag_balance from public.profiles where id=v_tag.tagged_user_id for update;
        v_tag_tax:=0;
        if v_tag_delta>0 and v_tag_balance<0 then
          v_tag_tax:=round((v_tag_delta*public.clown_tax_rate(v_tag_balance))::numeric,1);
          update public.tax_bucket
          set amount=round((coalesce(amount,0)+v_tag_tax)::numeric,1)
          where id=1;
        end if;

        perform public.apply_aura_delta_internal(
          v_tag.tagged_user_id,
          v_tag_delta-v_tag_tax,
          'tag_share',
          'Share from a tagged post vote'
        );
      end loop;
    end if;

    insert into public.vote_events(voter_id,target_user_id,post_id,source_type,old_value,new_value,delta)
    values(v_uid,v_owner,p_post_id,'post',v_old,p_value,v_gain);
  end if;

  return jsonb_build_object(
    'ok',true,
    'post_delta',v_gain,
    'voter_aura',v_new_voter,
    'callout',v_sentiment is not null,
    'callout_targets',v_callout_count,
    'callout_penalty',v_new_penalty
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.cast_profile_vote(p_target_id uuid, p_value integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_old integer := 0;
  v_gain numeric;
  v_cost_delta numeric;
  v_target_balance numeric;
  v_tax numeric := 0;
  v_net numeric;
  v_new_target numeric;
  v_new_voter numeric;
  v_big_count integer;
begin
  if v_uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
  if p_target_id = v_uid then raise exception 'cannot vote on yourself'; end if;
  perform pg_advisory_xact_lock(hashtextextended('aura-vote:'||v_uid::text,0));

  if p_value = 0 or abs(p_value) > 100 then raise exception 'vote must be a non-zero integer from -100 to 100'; end if;
  if not exists(select 1 from public.profiles where id=p_target_id and is_member=true) then raise exception 'target not found'; end if;

  select value into v_old from public.profile_votes
  where voter_id=v_uid and target_id=p_target_id
  for update;
  if not found then v_old := 0; end if;
  if v_old = p_value then return jsonb_build_object('ok',true,'unchanged',true); end if;

  if abs(p_value) >= 50 then
    select count(*) into v_big_count from public.vote_events
    where voter_id=v_uid and target_user_id=p_target_id
      and abs(new_value) >= 50 and source_type in ('post','profile','wisp')
      and created_at > now() - interval '24 hours';
    if v_big_count >= 2 then
      v_new_voter := public.apply_aura_delta_internal(v_uid,-50,'anti_glaze','Too many large votes to the same person in 24h');
      insert into public.vote_events(voter_id,target_user_id,source_type,old_value,new_value,delta)
      values(v_uid,p_target_id,'penalty',v_old,v_old,-50);
      return jsonb_build_object('ok',false,'reason','anti_glaze','penalty',-50,'voter_aura',v_new_voter);
    end if;
  end if;

  if v_old=0 then
    insert into public.profile_votes(voter_id,target_id,value) values(v_uid,p_target_id,p_value);
  else
    update public.profile_votes set value=p_value where voter_id=v_uid and target_id=p_target_id;
  end if;

  v_gain := p_value - v_old;
  v_cost_delta := public.vote_cost(p_value) - public.vote_cost(v_old);
  if v_cost_delta <> 0 then
    v_new_voter := public.apply_aura_delta_internal(v_uid,-v_cost_delta,'profile_vote_cost',
      case when v_cost_delta > 0 then 'Profile vote power cost' else 'Profile vote power refund' end);
  else
    select aura into v_new_voter from public.profiles where id=v_uid;
  end if;

  select aura into v_target_balance from public.profiles where id=p_target_id for update;
  v_net := v_gain;
  if v_gain > 0 and v_target_balance < 0 then
    v_tax := round((v_gain * public.clown_tax_rate(v_target_balance))::numeric,1);
    v_net := v_gain-v_tax;
    update public.tax_bucket set amount=round((coalesce(amount,0)+v_tax)::numeric,1) where id=1;
  end if;

  v_new_target := public.apply_aura_delta_internal(p_target_id,v_net,'profile_vote','Profile vote changed to '||p_value::text);

  insert into public.vote_events(voter_id,target_user_id,source_type,old_value,new_value,delta)
  values(v_uid,p_target_id,'profile',v_old,p_value,v_gain);

  return jsonb_build_object('ok',true,'target_aura',v_new_target,'voter_aura',v_new_voter,'tax',v_tax);
end;
$function$;

CREATE OR REPLACE FUNCTION public.friend_streak_from_vote_event()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
  if new.source_type in ('post','profile','square_story','wisp') then
    perform public.record_friend_interaction_internal(new.voter_id, new.target_user_id);
  end if;
  return new;
end;
$function$;

CREATE OR REPLACE FUNCTION public.get_aura_quest_state()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_today date := timezone('America/Chicago', now())::date;
  v_week date := date_trunc('week', timezone('America/Chicago', now()))::date;
  v_day_start timestamptz;
  v_day_end timestamptz;
  v_week_start timestamptz;
  v_week_end timestamptz;
  v_daily_post integer := 0;
  v_daily_square integer := 0;
  v_daily_votes integer := 0;
  v_weekly_post10 integer := 0;
  v_weekly_letters integer := 0;
  v_weekly_square5 integer := 0;
  v_weekly_all_complete boolean := false;
  v_weekly_bonus_claimed boolean := false;
  v_claimed text[];
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  v_day_start := v_today::timestamp at time zone 'America/Chicago';
  v_day_end := (v_today + 1)::timestamp at time zone 'America/Chicago';
  v_week_start := v_week::timestamp at time zone 'America/Chicago';
  v_week_end := (v_week + 7)::timestamp at time zone 'America/Chicago';

  select count(*)::integer into v_daily_post
  from public.posts p
  where p.user_id = v_uid
    and p.visibility = 'public'
    and (p.created_at at time zone 'UTC') >= v_day_start
    and (p.created_at at time zone 'UTC') < v_day_end;

  select count(*)::integer into v_daily_square
  from public.square_stories s
  where s.user_id = v_uid
    and s.created_at >= v_day_start
    and s.created_at < v_day_end;

  select count(distinct ve.target_user_id)::integer into v_daily_votes
  from public.vote_events ve
  where ve.voter_id = v_uid
    and ve.source_type in ('post','profile','square_story','wisp')
    and ve.created_at >= v_day_start
    and ve.created_at < v_day_end;

  select count(*)::integer into v_weekly_post10
  from public.posts p
  where p.user_id = v_uid
    and p.visibility = 'public'
    and coalesce(p.aura,0) >= 10
    and (p.created_at at time zone 'UTC') >= v_week_start
    and (p.created_at at time zone 'UTC') < v_week_end;

  select count(*)::integer into v_weekly_letters
  from public.aura_letters l
  where l.sender_id = v_uid
    and l.created_at >= v_week_start
    and l.created_at < v_week_end;

  select count(*)::integer into v_weekly_square5
  from public.vote_events ve
  where ve.target_user_id = v_uid
    and ve.source_type = 'square_story'
    and ve.new_value = 5
    and ve.created_at >= v_week_start
    and ve.created_at < v_week_end;

  v_weekly_all_complete :=
    v_weekly_post10 >= 1
    and v_weekly_letters >= 3
    and v_weekly_square5 >= 1;

  select coalesce(array_agg(q.quest_key), '{}'::text[])
  into v_claimed
  from public.quest_claims q
  where q.user_id = v_uid
    and (
      (q.quest_key like 'daily_%' and q.period_start = v_today)
      or
      (q.quest_key like 'weekly_%' and q.period_start = v_week)
    );

  v_weekly_bonus_claimed := 'weekly_all3_bonus' = any(v_claimed);

  return jsonb_build_object(
    'today', v_today,
    'week_start', v_week,
    'weekly_all_complete', v_weekly_all_complete,
    'weekly_bonus_claimed', v_weekly_bonus_claimed,
    'weekly_bonus_reward', 9,
    'daily', jsonb_build_array(
      jsonb_build_object('key','daily_post','title','Post something','description','Make a public feed post today','reward',1,'progress',least(v_daily_post,1),'target',1,'completed',v_daily_post >= 1,'claimed','daily_post'=any(v_claimed)),
      jsonb_build_object('key','daily_square','title','Visit the Square','description','Post a 12-hour picture in Aura Square','reward',1,'progress',least(v_daily_square,1),'target',1,'completed',v_daily_square >= 1,'claimed','daily_square'=any(v_claimed)),
      jsonb_build_object('key','daily_votes','title','Spread Aura','description','Vote on 3 different people today','reward',1,'progress',least(v_daily_votes,3),'target',3,'completed',v_daily_votes >= 3,'claimed','daily_votes'=any(v_claimed))
    ),
    'weekly', jsonb_build_array(
      jsonb_build_object('key','weekly_post10','title','Good post','description','Get a public post to +10 Aura this week','reward',3,'progress',least(v_weekly_post10,1),'target',1,'completed',v_weekly_post10 >= 1,'claimed','weekly_post10'=any(v_claimed)),
      jsonb_build_object('key','weekly_letters3','title','Good friend','description','Send 3 Aura letters this week','reward',3,'progress',least(v_weekly_letters,3),'target',3,'completed',v_weekly_letters >= 3,'claimed','weekly_letters3'=any(v_claimed)),
      jsonb_build_object('key','weekly_square5','title','Square hit','description','Receive a +5 vote on a Square post this week','reward',3,'progress',least(v_weekly_square5,1),'target',1,'completed',v_weekly_square5 >= 1,'claimed','weekly_square5'=any(v_claimed))
    )
  );
end;
$function$;

CREATE OR REPLACE FUNCTION public.run_aura_security_check()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$ insert into public.aura_security_checks(findings) select jsonb_build_object('balance_mismatches',(select count(*) from profiles p where abs(p.aura-coalesce((select balance_after from aura_ledger l where l.user_id=p.id order by id desc limit 1),p.aura))>0.01),'post_score_mismatches',(select count(*) from posts p where p.aura<>coalesce((select sum(value) from votes v where v.post_id=p.id),0)),'wisp_score_mismatches',(select count(*) from wisps w where w.aura<>coalesce((select sum(value) from wisp_votes v where v.wisp_id=w.id),0)),'comment_score_mismatches',(select count(*) from comments c where c.aura<>coalesce((select sum(value) from comment_votes v where v.comment_id=c.id),0)),'duplicate_checkins',(select count(*) from (select user_id,(created_at at time zone 'UTC' at time zone 'America/Chicago')::date d from aura_ledger where type='checkin' group by 1,2 having count(*)>1) d)); $function$;


