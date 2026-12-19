-- An external share is a capability link for one community-visible post.
-- No public feed, profile lookup, or lookup by numeric post ID is exposed.
begin;
create table aura_private.post_share_links (
  token uuid primary key default gen_random_uuid(),
  post_id bigint not null unique references public.posts(id) on delete cascade,
  created_at timestamptz not null default now()
);
alter table aura_private.post_share_links enable row level security;
revoke all on aura_private.post_share_links from public,anon,authenticated;

create function public.create_public_post_share(p_post_id bigint)
returns uuid
language plpgsql security definer set search_path = ''
as $$
declare v_token uuid;
begin
  if auth.uid() is null or not public.is_aura_member() then
    raise exception 'Sign in to share a post';
  end if;
  if not exists (
    select 1 from public.posts p
      join public.profiles author on author.id=p.user_id and author.is_member
    where p.id=p_post_id and p.visibility='public'
  ) then
    raise exception 'Only community posts can be shared outside Aura';
  end if;
  insert into aura_private.post_share_links(post_id) values(p_post_id)
  on conflict (post_id) do update set post_id=excluded.post_id
  returning token into v_token;
  return v_token;
end;
$$;

create function public.read_public_post_share(p_token uuid)
returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'post_id',p.id,
    'username',author.username,
    'text',p.text,
    'created_at',p.created_at,
    'images',coalesce(
      case when coalesce(cardinality(p.image_urls),0)>0 then p.image_urls
           when p.image_url is not null then array[p.image_url] end,
      array[]::text[]
    )
  )
  from aura_private.post_share_links s
  join public.posts p on p.id=s.post_id and p.visibility='public'
  join public.profiles author on author.id=p.user_id and author.is_member
  where s.token=p_token;
$$;

revoke all on function public.create_public_post_share(bigint),public.read_public_post_share(uuid) from public,anon,authenticated;
grant execute on function public.create_public_post_share(bigint) to authenticated;
-- Intentional anonymous access, but only for a valid, unguessable share token.
grant execute on function public.read_public_post_share(uuid) to anon,authenticated;
commit;
;