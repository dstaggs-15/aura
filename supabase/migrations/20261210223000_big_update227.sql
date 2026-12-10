-- BIG UPDATE227
-- Friend-only posts + Aura Square citizens and letters.
-- Additive schema changes only; existing posts remain public.

begin;

alter table public.posts
  add column if not exists visibility text;

update public.posts
set visibility = 'public'
where visibility is null;

alter table public.posts
  alter column visibility set default 'public',
  alter column visibility set not null;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.posts'::regclass
      and conname = 'posts_visibility_check'
  ) then
    alter table public.posts
      add constraint posts_visibility_check
      check (visibility in ('public', 'friends'));
  end if;
end
$$;

create index if not exists posts_visibility_created_idx
  on public.posts (visibility, created_at desc);

-- Friend-only visibility is enforced in RLS. Authors always retain access.
drop policy if exists posts_member_read on public.posts;
create policy posts_member_read
on public.posts
for select
to authenticated
using (
  public.is_aura_member()
  and (
    visibility = 'public'
    or user_id = (select auth.uid())
    or exists (
      select 1
      from public.friendships f
      where f.status = 'accepted'
        and (
          (f.requester_id = (select auth.uid()) and f.addressee_id = posts.user_id)
          or
          (f.addressee_id = (select auth.uid()) and f.requester_id = posts.user_id)
        )
    )
  )
);

-- Child rows inherit post visibility instead of leaking private-post metadata.
drop policy if exists comments_member_read on public.comments;
create policy comments_member_read
on public.comments
for select
to authenticated
using (
  public.is_aura_member()
  and exists (
    select 1 from public.posts p
    where p.id = comments.post_id
  )
);

drop policy if exists comments_self_insert on public.comments;
create policy comments_self_insert
on public.comments
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and public.is_aura_member()
  and exists (
    select 1 from public.posts p
    where p.id = comments.post_id
  )
);

drop policy if exists votes_member_read on public.votes;
create policy votes_member_read
on public.votes
for select
to authenticated
using (
  public.is_aura_member()
  and exists (
    select 1 from public.posts p
    where p.id = votes.post_id
  )
);

drop policy if exists "members can read comment votes" on public.comment_votes;
create policy "members can read comment votes"
on public.comment_votes
for select
to authenticated
using (
  public.is_aura_member()
  and exists (
    select 1
    from public.comments c
    join public.posts p on p.id = c.post_id
    where c.id = comment_votes.comment_id
  )
);

drop policy if exists tags_member_read on public.post_tags;
create policy tags_member_read
on public.post_tags
for select
to authenticated
using (
  public.is_aura_member()
  and exists (
    select 1 from public.posts p
    where p.id = post_tags.post_id
  )
);

drop policy if exists post_callout_targets_member_read on public.post_callout_targets;
create policy post_callout_targets_member_read
on public.post_callout_targets
for select
to authenticated
using (
  public.is_aura_member()
  and exists (
    select 1 from public.posts p
    where p.id = post_callout_targets.post_id
  )
);

-- Views must obey the caller's RLS policies.
alter view public.post_comment_counts set (security_invoker = true);

-- SECURITY DEFINER voting RPCs bypass table RLS, so guard the underlying vote
-- tables before they can be changed. auth.uid() remains the signed-in caller.
create or replace function public.enforce_visible_post_vote()
returns trigger
language plpgsql
set search_path = public
as $$
begin
  if auth.uid() is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  if not exists (
    select 1
    from public.posts p
    where p.id = new.post_id
      and (
        p.visibility = 'public'
        or p.user_id = auth.uid()
        or exists (
          select 1 from public.friendships f
          where f.status = 'accepted'
            and (
              (f.requester_id = auth.uid() and f.addressee_id = p.user_id)
              or
              (f.addressee_id = auth.uid() and f.requester_id = p.user_id)
            )
        )
      )
  ) then
    raise exception 'post is not available to you';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_visible_post_vote on public.votes;
create trigger enforce_visible_post_vote
before insert or update on public.votes
for each row execute function public.enforce_visible_post_vote();

create or replace function public.enforce_visible_comment_vote()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_post_id bigint;
begin
  if auth.uid() is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  select c.post_id into v_post_id
  from public.comments c
  where c.id = new.comment_id;

  if v_post_id is null or not exists (
    select 1
    from public.posts p
    where p.id = v_post_id
      and (
        p.visibility = 'public'
        or p.user_id = auth.uid()
        or exists (
          select 1 from public.friendships f
          where f.status = 'accepted'
            and (
              (f.requester_id = auth.uid() and f.addressee_id = p.user_id)
              or
              (f.addressee_id = auth.uid() and f.requester_id = p.user_id)
            )
        )
      )
  ) then
    raise exception 'comment is not available to you';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_visible_comment_vote on public.comment_votes;
create trigger enforce_visible_comment_vote
before insert or update on public.comment_votes
for each row execute function public.enforce_visible_comment_vote();

-- Friends-only posts should not win the public weekly prize pool.
create or replace function public.settle_weekly_round()
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_start timestamptz := date_trunc('week', now()) - interval '7 days';
  v_end timestamptz := date_trunc('week', now());
  v_post bigint;
  v_user uuid;
  v_pool numeric;
begin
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
  order by aura desc, created_at asc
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
$$;

-- Aura Square citizen customization.
create table if not exists public.aura_citizens (
  user_id uuid primary key references public.profiles(id) on delete cascade,
  drawing jsonb not null default '[]'::jsonb,
  phrases text[] not null default '{}'::text[],
  updated_at timestamptz not null default now(),
  constraint aura_citizens_drawing_array check (
    jsonb_typeof(drawing) = 'array'
    and octet_length(drawing::text) <= 60000
  ),
  constraint aura_citizens_phrase_count check (
    cardinality(phrases) <= 5
  ),
  constraint aura_citizens_phrase_bytes check (
    octet_length(array_to_string(phrases, '')) <= 500
  )
);

alter table public.aura_citizens enable row level security;

drop policy if exists aura_citizens_member_read on public.aura_citizens;
create policy aura_citizens_member_read
on public.aura_citizens
for select
to authenticated
using (public.is_aura_member());

drop policy if exists aura_citizens_self_insert on public.aura_citizens;
create policy aura_citizens_self_insert
on public.aura_citizens
for insert
to authenticated
with check (
  user_id = (select auth.uid())
  and public.is_aura_member()
  and cardinality(phrases) <= 5
  and not exists (
    select 1 from unnest(phrases) phrase
    where char_length(phrase) > 100
  )
);

drop policy if exists aura_citizens_self_update on public.aura_citizens;
create policy aura_citizens_self_update
on public.aura_citizens
for update
to authenticated
using (
  user_id = (select auth.uid())
  and public.is_aura_member()
)
with check (
  user_id = (select auth.uid())
  and public.is_aura_member()
  and cardinality(phrases) <= 5
  and not exists (
    select 1 from unnest(phrases) phrase
    where char_length(phrase) > 100
  )
);

revoke all on public.aura_citizens from anon;
grant select, insert, update on public.aura_citizens to authenticated;

-- Friend-to-friend paper letters.
create table if not exists public.aura_letters (
  id bigint generated by default as identity primary key,
  sender_id uuid not null references public.profiles(id) on delete cascade,
  recipient_id uuid not null references public.profiles(id) on delete cascade,
  body text not null,
  reply_to_id bigint references public.aura_letters(id) on delete set null,
  opened_at timestamptz,
  created_at timestamptz not null default now(),
  constraint aura_letters_not_self check (sender_id <> recipient_id),
  constraint aura_letters_body_check check (
    char_length(trim(body)) between 1 and 2000
  )
);

create index if not exists aura_letters_recipient_unread_idx
  on public.aura_letters (recipient_id, opened_at, created_at desc);

create index if not exists aura_letters_sender_created_idx
  on public.aura_letters (sender_id, created_at desc);

alter table public.aura_letters enable row level security;

drop policy if exists aura_letters_participant_read on public.aura_letters;
create policy aura_letters_participant_read
on public.aura_letters
for select
to authenticated
using (
  public.is_aura_member()
  and (
    sender_id = (select auth.uid())
    or recipient_id = (select auth.uid())
  )
);

drop policy if exists aura_letters_friend_insert on public.aura_letters;
create policy aura_letters_friend_insert
on public.aura_letters
for insert
to authenticated
with check (
  sender_id = (select auth.uid())
  and public.is_aura_member()
  and exists (
    select 1
    from public.friendships f
    where f.status = 'accepted'
      and (
        (f.requester_id = sender_id and f.addressee_id = recipient_id)
        or
        (f.addressee_id = sender_id and f.requester_id = recipient_id)
      )
  )
);

drop policy if exists aura_letters_recipient_open on public.aura_letters;
create policy aura_letters_recipient_open
on public.aura_letters
for update
to authenticated
using (
  recipient_id = (select auth.uid())
  and public.is_aura_member()
)
with check (
  recipient_id = (select auth.uid())
  and public.is_aura_member()
);

revoke all on public.aura_letters from anon;
revoke update on public.aura_letters from authenticated;
grant select, insert on public.aura_letters to authenticated;
grant update (opened_at) on public.aura_letters to authenticated;

do $$
declare
  seq_name text;
begin
  select pg_get_serial_sequence('public.aura_letters', 'id') into seq_name;
  if seq_name is not null then
    execute format('grant usage, select on sequence %s to authenticated', seq_name);
  end if;
end
$$;

-- Realtime: citizen updates and letter delivery/unread dots.
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'aura_citizens'
  ) then
    alter publication supabase_realtime add table public.aura_citizens;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime'
      and schemaname = 'public'
      and tablename = 'aura_letters'
  ) then
    alter publication supabase_realtime add table public.aura_letters;
  end if;
end
$$;


-- Keep a post's audience fixed after publishing. This prevents a post with
-- existing public-only targets from being converted into a private post later.
create or replace function public.enforce_post_visibility_integrity()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  if tg_op = 'UPDATE' and new.visibility is distinct from old.visibility then
    raise exception 'post visibility cannot be changed after publishing';
  end if;

  if new.visibility = 'friends'
     and new.callout_target_id is not null
     and new.callout_target_id <> new.user_id
     and not exists (
       select 1 from public.friendships f
       where f.status = 'accepted'
         and (
           (f.requester_id = new.user_id and f.addressee_id = new.callout_target_id)
           or
           (f.addressee_id = new.user_id and f.requester_id = new.callout_target_id)
         )
     ) then
    raise exception 'friends-only posts may only call out friends';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_post_visibility_integrity on public.posts;
create trigger enforce_post_visibility_integrity
before insert or update on public.posts
for each row execute function public.enforce_post_visibility_integrity();

create or replace function public.enforce_private_post_tag_friend()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
  v_visibility text;
begin
  select p.user_id, p.visibility
    into v_author, v_visibility
  from public.posts p
  where p.id = new.post_id;

  if v_visibility = 'friends'
     and new.tagged_user_id <> v_author
     and not exists (
       select 1 from public.friendships f
       where f.status = 'accepted'
         and (
           (f.requester_id = v_author and f.addressee_id = new.tagged_user_id)
           or
           (f.addressee_id = v_author and f.requester_id = new.tagged_user_id)
         )
     ) then
    raise exception 'friends-only posts may only tag friends';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_private_post_tag_friend on public.post_tags;
create trigger enforce_private_post_tag_friend
before insert or update on public.post_tags
for each row execute function public.enforce_private_post_tag_friend();

create or replace function public.enforce_private_post_callout_friend()
returns trigger
language plpgsql
security definer
set search_path = public
as $$
declare
  v_author uuid;
  v_visibility text;
begin
  select p.user_id, p.visibility
    into v_author, v_visibility
  from public.posts p
  where p.id = new.post_id;

  if v_visibility = 'friends'
     and new.user_id <> v_author
     and not exists (
       select 1 from public.friendships f
       where f.status = 'accepted'
         and (
           (f.requester_id = v_author and f.addressee_id = new.user_id)
           or
           (f.addressee_id = v_author and f.requester_id = new.user_id)
         )
     ) then
    raise exception 'friends-only posts may only call out friends';
  end if;

  return new;
end;
$$;

drop trigger if exists enforce_private_post_callout_friend on public.post_callout_targets;
create trigger enforce_private_post_callout_friend
before insert or update on public.post_callout_targets
for each row execute function public.enforce_private_post_callout_friend();

comment on column public.posts.visibility is
  'BIG UPDATE227: public or accepted-friends-only visibility.';

comment on table public.aura_citizens is
  'BIG UPDATE227: Aura Square stick-figure drawing and five short phrases.';

comment on table public.aura_letters is
  'BIG UPDATE227: friend-only letters delivered through Aura Square.';

commit;