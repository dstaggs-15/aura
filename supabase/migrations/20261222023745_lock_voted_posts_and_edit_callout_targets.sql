-- Permanently lock editing once a post receives its first vote, including net-zero scores.
alter table public.posts add column if not exists has_votes boolean not null default false;

update public.posts p
set has_votes = true
where not p.has_votes and (
  coalesce(p.aura, 0) <> 0 or coalesce(p.callout_penalty, 0) <> 0
  or exists (select 1 from public.votes v where v.post_id = p.id)
  or exists (select 1 from public.vote_events e where e.post_id = p.id and e.source_type = 'post')
);

create or replace function public.mark_post_voted()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  update public.posts set has_votes = true where id = new.post_id and not has_votes;
  return new;
end;
$$;
revoke all on function public.mark_post_voted() from public, anon, authenticated;
create or replace trigger trg_mark_post_voted after insert on public.votes
for each row execute function public.mark_post_voted();

-- Protect direct link inserts used by older clients too. The vote RPC and edit
-- RPC lock the same parent row before reading/modifying the participants.
create or replace function public.guard_post_participant_insert()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  v_post public.posts;
  v_target uuid;
begin
  select * into v_post from public.posts where id = new.post_id for update;
  if not found or (auth.uid() is not null and (v_post.user_id is distinct from auth.uid() or not public.is_aura_member())) then raise exception 'post not found'; end if;
  if v_post.has_votes or exists (select 1 from public.votes where post_id = v_post.id) then
    raise exception 'This post has received votes and can no longer be edited.';
  end if;
  if v_post.edit_count <> 0 then raise exception 'post cannot be edited again'; end if;
  if tg_table_name = 'post_callout_targets' then
    if v_post.callout_sentiment is null then raise exception 'post is not a callout'; end if;
    v_target := new.user_id;
  else
    v_target := new.tagged_user_id;
  end if;
  if v_target = v_post.user_id or not exists (
    select 1 from public.profiles where id = v_target and is_member
  ) then raise exception 'Choose another Aura member.'; end if;
  return new;
end;
$$;
revoke all on function public.guard_post_participant_insert() from public, anon, authenticated;
create or replace trigger trg_guard_post_participant_insert before insert on public.post_callout_targets
for each row execute function public.guard_post_participant_insert();
create or replace trigger trg_guard_post_participant_insert before insert on public.post_tags
for each row execute function public.guard_post_participant_insert();
-- Clients never need to delete or update these rows directly. The checked edit RPC
-- performs replacement in the same transaction; foreign-key cascades still work.
revoke delete, update on public.post_callout_targets, public.post_tags from authenticated, anon, public;

create or replace function public.edit_my_post_with_callout(
  p_post_id bigint, p_text text, p_callout_target_ids uuid[]
)
returns public.posts language plpgsql security definer set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.posts;
  v_targets uuid[];
begin
  if v_uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
  if length(trim(coalesce(p_text,''))) not between 1 and 2000 then
    raise exception 'post must be 1-2000 characters';
  end if;

  select * into v_post from public.posts
    where id = p_post_id and user_id = v_uid for update;
  if not found then raise exception 'post not found'; end if;
  if v_post.has_votes or exists (select 1 from public.votes where post_id = p_post_id) then
    raise exception 'This post has received votes and can no longer be edited.';
  end if;
  if v_post.edit_count <> 0 then raise exception 'post cannot be edited again'; end if;

  if p_callout_target_ids is not null then
    if v_post.callout_sentiment is null then raise exception 'post is not a callout'; end if;
    if cardinality(p_callout_target_ids) < 1 then raise exception 'Choose at least one callout target.'; end if;
    if exists (
      select 1 from unnest(p_callout_target_ids) u(id)
      where u.id is null or u.id = v_uid or not exists (
        select 1 from public.profiles p where p.id = u.id and p.is_member
      )
    ) then raise exception 'Choose other Aura members.'; end if;
    select array_agg(id order by first_pos) into v_targets from (
      select id, min(pos) first_pos from unnest(p_callout_target_ids) with ordinality u(id,pos) group by id
    ) dedup;
    -- Replace the entire roster, keeping the original good/bad sentiment.
    delete from public.post_callout_targets where post_id = p_post_id;
    insert into public.post_callout_targets(post_id,user_id)
      select p_post_id,id from unnest(v_targets) u(id);
    update public.posts set text = trim(p_text), callout_target_id = v_targets[1],
      edit_count = edit_count + 1 where id = p_post_id returning * into v_post;
  else
    update public.posts set text = trim(p_text), edit_count = edit_count + 1
      where id = p_post_id returning * into v_post;
  end if;
  return v_post;
end;
$$;
revoke all on function public.edit_my_post_with_callout(bigint,text,uuid[]) from public, anon;
grant execute on function public.edit_my_post_with_callout(bigint,text,uuid[]) to authenticated;

-- Keep older app versions working but enforce exactly the same first-vote lock.
create or replace function public.edit_my_post(p_post_id bigint,p_text text)
returns public.posts language plpgsql security invoker set search_path = ''
as $$
begin
  return public.edit_my_post_with_callout(p_post_id,p_text,null::uuid[]);
end;
$$;
revoke all on function public.edit_my_post(bigint,text) from public, anon;
grant execute on function public.edit_my_post(bigint,text) to authenticated;

-- Publish all participants atomically; a voter can never see an incomplete callout.
create or replace function public.create_my_post_with_targets(
  p_text text, p_image_urls text[], p_visibility text,
  p_callout_sentiment text, p_callout_target_ids uuid[], p_tag_ids uuid[]
)
returns public.posts language plpgsql security invoker set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_post public.posts;
  v_targets uuid[] := coalesce(p_callout_target_ids, '{}'::uuid[]);
  v_tags uuid[] := coalesce(p_tag_ids, '{}'::uuid[]);
  v_images text[] := coalesce(p_image_urls, '{}'::text[]);
begin
  if v_uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
  if length(trim(coalesce(p_text,''))) not between 1 and 2000 then raise exception 'post must be 1-2000 characters'; end if;
  if cardinality(v_images) > 3 then raise exception 'You can add up to 3 photos per post'; end if;
  if p_visibility is null or p_visibility not in ('public','friends') then raise exception 'Invalid post visibility'; end if;
  if p_callout_sentiment is null then
    if cardinality(v_targets) <> 0 then raise exception 'Choose a callout type'; end if;
  elsif p_callout_sentiment not in ('good','bad') or cardinality(v_targets) < 1 then
    raise exception 'Choose a callout type and at least one target';
  end if;
  if exists (
    select 1 from unnest(v_targets || v_tags) u(id)
    where u.id is null or u.id = v_uid or not exists (
      select 1 from public.profiles p where p.id = u.id and p.is_member
    )
  ) then raise exception 'Choose other Aura members.'; end if;

  insert into public.posts(user_id,text,image_url,image_urls,visibility,callout_sentiment,callout_target_id,aura,created_at,has_votes)
  values(v_uid,trim(p_text),v_images[1],v_images,p_visibility,p_callout_sentiment,v_targets[1],0,timezone('UTC',now()),false)
  returning * into v_post;

  insert into public.post_callout_targets(post_id,user_id)
    select distinct v_post.id,id from unnest(v_targets) u(id);
  insert into public.post_tags(post_id,tagged_user_id)
    select distinct v_post.id,id from unnest(v_tags) u(id);
  return v_post;
end;
$$;
revoke all on function public.create_my_post_with_targets(text,text[],text,text,uuid[],uuid[]) from public, anon;
grant execute on function public.create_my_post_with_targets(text,text[],text,text,uuid[],uuid[]) to authenticated;
notify pgrst, 'reload schema';
