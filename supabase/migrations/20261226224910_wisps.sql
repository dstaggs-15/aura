-- Wisps are separate from posts and the Aura economy. Storage is private;
-- only the authenticated Edge Function can write or remove the video objects.
create extension if not exists pg_net with schema extensions;
create schema if not exists aura_private;

create table public.wisps (
  id uuid primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  storage_path text not null unique,
  duration_ms integer not null check (duration_ms between 1 and 6000),
  file_bytes integer not null check (file_bytes between 1 and 1572864),
  content_type text not null check (content_type in ('video/mp4','video/webm','video/quicktime')),
  state text not null default 'uploading' check (state in ('uploading','ready','deleting')),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null default (now() + interval '24 hours'),
  starred_at timestamptz
);
create index wisps_owner_idx on public.wisps(user_id, state, created_at desc);
create index wisps_cleanup_idx on public.wisps(state, expires_at) where starred_at is null;
alter table public.wisps enable row level security;
revoke all on public.wisps from public, anon, authenticated;
grant select on public.wisps to authenticated;
grant all on public.wisps to service_role;
create policy wisps_member_read on public.wisps for select to authenticated using (
  (select public.is_aura_member()) and state = 'ready'
  and (starred_at is not null or expires_at > now())
  and exists (select 1 from public.profiles p where p.id = user_id and p.is_member)
);

create table public.wisp_views (
  wisp_id uuid not null references public.wisps(id) on delete cascade,
  viewer_id uuid not null references public.profiles(id) on delete cascade,
  viewed_at timestamptz not null default now(),
  primary key(wisp_id, viewer_id)
);
create index wisp_views_viewer_idx on public.wisp_views(viewer_id);
alter table public.wisp_views enable row level security;
revoke all on public.wisp_views from public, anon, authenticated;
grant select, insert on public.wisp_views to authenticated;
grant all on public.wisp_views to service_role;
create policy wisp_views_own_read on public.wisp_views for select to authenticated using (
  viewer_id = (select auth.uid()) and (select public.is_aura_member())
);
create policy wisp_views_own_insert on public.wisp_views for insert to authenticated with check (
  viewer_id = (select auth.uid()) and (select public.is_aura_member())
  and exists (select 1 from public.wisps w where w.id = wisp_id and w.user_id <> (select auth.uid()))
);

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values ('wisps','wisps',false,1572864,array['video/mp4','video/webm','video/quicktime'])
on conflict (id) do update set public=false, file_size_limit=excluded.file_size_limit, allowed_mime_types=excluded.allowed_mime_types;
create policy wisps_member_download on storage.objects for select to authenticated using (
  bucket_id = 'wisps' and (select public.is_aura_member())
  and exists (select 1 from public.wisps w where w.storage_path = name and w.state = 'ready'
    and (w.starred_at is not null or w.expires_at > now()))
);

-- All state transitions acquire a per-owner advisory lock, including concurrent
-- upload reservations on different devices. Only the trusted edge worker calls them.
create function public.wisp_reserve(p_user uuid,p_id uuid,p_duration integer,p_bytes integer,p_type text)
returns public.wisps language plpgsql security invoker set search_path = '' as $$
declare w public.wisps; ext text;
begin
  if not exists(select 1 from public.profiles where id=p_user and is_member) then raise exception 'Not an Aura member'; end if;
  perform pg_advisory_xact_lock(hashtextextended('wisp:' || p_user::text,0));
  select * into w from public.wisps where id=p_id;
  if found then
    if w.user_id <> p_user then raise exception 'Invalid Wisp'; end if;
    if w.state='ready' then return w; end if;
    raise exception 'This Wisp is still being processed. Refresh in a moment.';
  end if;
  if exists(select 1 from public.wisps where user_id=p_user and starred_at is null and
     ((state='ready' and expires_at>now()) or (state='uploading' and created_at>now()-interval '10 minutes'))) then
    raise exception 'You already have an active Wisp. Star or delete it before posting another.';
  end if;
  ext := case p_type when 'video/mp4' then 'mp4' when 'video/webm' then 'webm' when 'video/quicktime' then 'mov' else null end;
  if ext is null then raise exception 'Unsupported video format'; end if;
  insert into public.wisps(id,user_id,storage_path,duration_ms,file_bytes,content_type)
    values (p_id,p_user,p_user::text||'/'||p_id::text||'.'||ext,p_duration,p_bytes,p_type) returning * into w;
  return w;
end $$;

create function public.wisp_finalize(p_user uuid,p_id uuid)
returns public.wisps language plpgsql security invoker set search_path='' as $$
declare w public.wisps;
begin
  perform pg_advisory_xact_lock(hashtextextended('wisp:' || p_user::text,0));
  update public.wisps set state='ready',created_at=now(),expires_at=now()+interval '24 hours'
    where id=p_id and user_id=p_user and state='uploading' returning * into w;
  if not found then raise exception 'Wisp upload expired or was removed'; end if;
  return w;
end $$;

create function public.wisp_change(p_user uuid,p_id uuid,p_action text)
returns public.wisps language plpgsql security invoker set search_path='' as $$
declare w public.wisps;
begin
  if not exists(select 1 from public.profiles where id=p_user and is_member) then raise exception 'Not an Aura member'; end if;
  perform pg_advisory_xact_lock(hashtextextended('wisp:' || p_user::text,0));
  select * into w from public.wisps where id=p_id and user_id=p_user for update;
  if not found then raise exception 'Wisp not found'; end if;
  if p_action='delete' then
    update public.wisps set state='deleting' where id=p_id returning * into w;
  elsif w.state<>'ready' then raise exception 'Wisp is no longer available';
  elsif p_action='star' then
    if w.starred_at is not null then return w; end if;
    if w.expires_at<=now() then raise exception 'This Wisp has expired'; end if;
    if (select count(*) from public.wisps where user_id=p_user and state='ready' and starred_at is not null)>=2 then
      raise exception 'You can keep only two starred Wisps. Remove a star first.';
    end if;
    update public.wisps set starred_at=now() where id=p_id returning * into w;
  elsif p_action='unstar' then
    if w.starred_at is null then return w; end if;
    if w.expires_at<=now() then
      update public.wisps set state='deleting',starred_at=null where id=p_id returning * into w;
    else
      if exists(select 1 from public.wisps where user_id=p_user and id<>p_id and starred_at is null and
          ((state='ready' and expires_at>now()) or (state='uploading' and created_at>now()-interval '10 minutes'))) then
        raise exception 'Delete your current active Wisp before removing this star.';
      end if;
      update public.wisps set starred_at=null where id=p_id returning * into w;
    end if;
  else raise exception 'Unknown Wisp action';
  end if;
  return w;
end $$;

create function public.wisp_cleanup_batch()
returns table(id uuid,storage_path text) language plpgsql security invoker set search_path='' as $$
begin
  return query with due as (
    select w.id from public.wisps w
    where w.state='deleting' or (w.state='ready' and w.starred_at is null and w.expires_at<=now())
       or (w.state='uploading' and w.created_at<=now()-interval '10 minutes')
    order by w.created_at limit 100 for update skip locked
  )
  update public.wisps w set state='deleting' from due where w.id=due.id returning w.id,w.storage_path;
  -- Also remove old objects whose owner was deleted or whose upload never finalized.
  return query select null::uuid,o.name from storage.objects o
    where o.bucket_id='wisps' and o.created_at<=now()-interval '10 minutes'
      and not exists(select 1 from public.wisps w where w.storage_path=o.name)
    limit 100;
end $$;
revoke all on function public.wisp_reserve(uuid,uuid,integer,integer,text), public.wisp_finalize(uuid,uuid),
  public.wisp_change(uuid,uuid,text), public.wisp_cleanup_batch() from public,anon,authenticated;
grant execute on function public.wisp_reserve(uuid,uuid,integer,integer,text), public.wisp_finalize(uuid,uuid),
  public.wisp_change(uuid,uuid,text), public.wisp_cleanup_batch() to service_role;

-- Internal scheduler key is generated and stored in Vault, never in the repo.
do $$ begin
  if not exists(select 1 from vault.secrets where name='aura_wisps_job_token') then
    perform vault.create_secret(gen_random_uuid()::text||gen_random_uuid()::text,'aura_wisps_job_token','Private Wisps scheduler authentication');
  end if;
end $$;
create function public.wisp_verify_job(p_token text) returns boolean
language sql stable security definer set search_path='' as $$
  select coalesce(length(p_token)>40 and p_token=(select decrypted_secret from vault.decrypted_secrets where name='aura_wisps_job_token' limit 1),false)
$$;
revoke all on function public.wisp_verify_job(text) from public,anon,authenticated;
grant execute on function public.wisp_verify_job(text) to service_role;

create function aura_private.dispatch_wisp_cleanup() returns bigint
language sql security definer set search_path='' as $$
  select net.http_post(
    url:='https://brncncciotzqtdooxlnl.supabase.co/functions/v1/wisps',
    headers:=jsonb_build_object('Content-Type','application/json','x-wisps-job-token',
      (select decrypted_secret from vault.decrypted_secrets where name='aura_wisps_job_token' limit 1)),
    body:='{"action":"cleanup"}'::jsonb,timeout_milliseconds:=55000
  )
$$;
revoke all on function aura_private.dispatch_wisp_cleanup() from public,anon,authenticated;
select cron.schedule('aura-wisps-cleanup','*/5 * * * *','select aura_private.dispatch_wisp_cleanup()');

-- One-time announcement claim prevents duplicate launch notifications.
create table aura_private.wisp_launch (
  key text primary key,
  announcement_id bigint,
  claimed_at timestamptz not null default now(),
  sent_count integer,
  finished_at timestamptz
);
revoke all on aura_private.wisp_launch from public,anon,authenticated;
create function public.wisp_claim_launch() returns boolean
language plpgsql security definer set search_path='' as $$
declare aid bigint;
begin
  insert into aura_private.wisp_launch(key) values ('wisps-v1') on conflict do nothing;
  if not found then return false; end if;
  insert into public.announcements(author_id,message) values
    ('47001ee1-c4b8-4661-9657-016e9e6299ff','Wisps are here! Try the new tab next to Feed. Share a six-second video that vanishes after 24 hours, and star up to two favorites to keep on your profile.')
    returning id into aid;
  update aura_private.wisp_launch set announcement_id=aid where key='wisps-v1';
  return true;
end $$;
create function public.wisp_finish_launch(p_count integer) returns void
language sql security definer set search_path='' as $$
  update aura_private.wisp_launch set sent_count=p_count,finished_at=now() where key='wisps-v1'
$$;
revoke all on function public.wisp_claim_launch(),public.wisp_finish_launch(integer) from public,anon,authenticated;
grant execute on function public.wisp_claim_launch(),public.wisp_finish_launch(integer) to service_role;
