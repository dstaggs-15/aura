create function public.guard_aura_content_insert() returns trigger language plpgsql set search_path=public as $$ begin if current_user in ('authenticated','anon') then if coalesce(new.aura,0)<>0 then raise exception 'Initial score must be zero'; end if; new.aura:=0; new.created_at:=timezone('UTC',now()); if tg_table_name='posts' then new.callout_penalty:=0; new.edit_count:=0; end if; end if; return new; end $$;
create trigger guard_aura_post_insert before insert on public.posts for each row execute function public.guard_aura_content_insert();
create trigger guard_aura_comment_insert before insert on public.comments for each row execute function public.guard_aura_content_insert();
revoke update on public.notifications from authenticated; grant update(read_at) on public.notifications to authenticated;
revoke update on public.comments from authenticated;
revoke execute on function public.guard_aura_content_insert() from public,anon,authenticated;
CREATE OR REPLACE FUNCTION public.cast_comment_vote(p_comment_id bigint, p_value integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid:=auth.uid();
  v_owner uuid;
  v_old integer:=0;
  v_delta integer;
begin
  if v_uid is null or not exists(select 1 from public.profiles where id=v_uid and is_member=true) then
    raise exception 'Not authorized';
  end if;
  if p_value not in (-1,1) then raise exception 'Comment votes must be +1 or -1'; end if;

  if not exists(select 1 from public.comments c join public.posts p on p.id=c.post_id where c.id=p_comment_id and (p.visibility='public' or p.user_id=v_uid or exists(select 1 from public.friendships f where f.status='accepted' and ((f.requester_id=v_uid and f.addressee_id=p.user_id) or (f.addressee_id=v_uid and f.requester_id=p.user_id))))) then raise exception 'Comment not found'; end if;
  select user_id into v_owner from public.comments where id=p_comment_id for update;
  if v_owner is null then raise exception 'Comment not found'; end if;
  if v_owner=v_uid then raise exception 'You cannot vote on your own comment'; end if;

  select value into v_old from public.comment_votes where comment_id=p_comment_id and voter_id=v_uid;
  v_old:=coalesce(v_old,0);
  if v_old=p_value then return jsonb_build_object('ok',true,'unchanged',true); end if;

  v_delta:=p_value-v_old;
  insert into public.comment_votes(comment_id,voter_id,value)
  values(p_comment_id,v_uid,p_value)
  on conflict(comment_id,voter_id) do update set value=excluded.value,updated_at=now();

  update public.comments set aura=aura+v_delta where id=p_comment_id;
  perform public.apply_aura_delta_internal(v_owner,v_delta,'comment_vote','Comment vote');

  return jsonb_build_object('ok',true,'delta',v_delta);
end;
$function$
;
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
          and ve.source_type in ('post','profile')
          and ve.created_at > now() - interval '24 hours'
        group by ve.target_user_id
      ) x;
    else
      select count(*) into v_big_count
      from public.vote_events
      where voter_id = v_uid
        and target_user_id = v_owner
        and abs(new_value) >= 50
        and source_type in ('post','profile')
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
$function$
;
CREATE OR REPLACE FUNCTION public.settle_weekly_round()
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_start timestamptz := date_trunc('week', now()) - interval '7 days';
  v_end timestamptz := date_trunc('week', now());
  v_post bigint;
  v_user uuid;
  v_pool numeric;
begin
  perform pg_advisory_xact_lock(74829103);
  if exists(
    select 1
    from public.weekly_rounds
    where starts_at=v_start
      and settled_at is not null
  ) then
    return;
  end if;

  select id,user_id into v_post,v_user
  from public.posts
  where created_at >= v_start
    and created_at < v_end
    and visibility = 'public'
  order by (select coalesce(sum(v.value),0) from public.votes v where v.post_id=posts.id) desc, created_at asc
  limit 1;

  select coalesce(amount,0) into v_pool
  from public.tax_bucket
  where id=1
  for update;

  insert into public.weekly_rounds(
    starts_at,ends_at,winner_post_id,winner_user_id,pool_amount,settled_at
  )
  values(v_start,v_end,v_post,v_user,v_pool,now())
  on conflict do nothing;

  if v_user is not null and v_pool > 0 then
    update public.tax_bucket
    set amount=0,last_reset=current_date
    where id=1;

    perform public.apply_aura_delta_internal(
      v_user,
      v_pool,
      'weekly_prize',
      'Weekly top post prize'
    );
  end if;
end;
$function$
;
create table public.aura_security_checks(id bigint generated always as identity primary key, checked_at timestamptz not null default now(), findings jsonb not null);
alter table public.aura_security_checks enable row level security;
revoke all on public.aura_security_checks from anon,authenticated;
grant select on public.aura_security_checks to authenticated;
create policy founder_security_read on public.aura_security_checks for select to authenticated using (auth.uid()='47001ee1-c4b8-4661-9657-016e9e6299ff'::uuid);
create function public.run_aura_security_check() returns void language sql security definer set search_path=public as $$ insert into public.aura_security_checks(findings) select jsonb_build_object('balance_mismatches',(select count(*) from profiles p where abs(p.aura-coalesce((select balance_after from aura_ledger l where l.user_id=p.id order by id desc limit 1),p.aura))>0.01),'post_score_mismatches',(select count(*) from posts p where p.aura<>coalesce((select sum(value) from votes v where v.post_id=p.id),0)),'comment_score_mismatches',(select count(*) from comments c where c.aura<>coalesce((select sum(value) from comment_votes v where v.comment_id=c.id),0)),'duplicate_checkins',(select count(*) from (select user_id,(created_at at time zone 'UTC' at time zone 'America/Chicago')::date d from aura_ledger where type='checkin' group by 1,2 having count(*)>1) d)); $$;
revoke execute on function public.run_aura_security_check() from public,anon,authenticated;
select public.run_aura_security_check();
select cron.schedule('aura-security-integrity','*/30 * * * *','select public.run_aura_security_check()');