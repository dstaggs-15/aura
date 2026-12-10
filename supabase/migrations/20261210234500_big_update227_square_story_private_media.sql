-- BIG UPDATE227: keep Aura Square story media private and time-bound.

alter table public.square_stories
  add column if not exists image_path text;

alter table public.square_stories
  alter column image_url drop not null;

alter table public.square_stories
  drop constraint if exists square_stories_image_path_check;

alter table public.square_stories
  add constraint square_stories_image_path_check
  check (image_path is null or char_length(image_path) between 1 and 512);

alter table public.square_story_votes
  drop constraint if exists square_story_votes_value_check;

alter table public.square_story_votes
  add constraint square_story_votes_value_check
  check (value in (-5,-1,0,1,5));

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'square-stories',
  'square-stories',
  false,
  8388608,
  array['image/jpeg','image/png','image/webp','image/gif']
)
on conflict (id) do update
set public = excluded.public,
    file_size_limit = excluded.file_size_limit,
    allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists "Aura members upload their square stories" on storage.objects;
create policy "Aura members upload their square stories"
on storage.objects
for insert
to authenticated
with check (
  bucket_id = 'square-stories'
  and public.is_aura_member()
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop policy if exists "Aura members read active square story media" on storage.objects;
create policy "Aura members read active square story media"
on storage.objects
for select
to authenticated
using (
  bucket_id = 'square-stories'
  and public.is_aura_member()
  and exists (
    select 1
    from public.square_stories s
    where s.image_path = name
      and s.expires_at > now()
  )
);

drop policy if exists "Aura members delete their square story media" on storage.objects;
create policy "Aura members delete their square story media"
on storage.objects
for delete
to authenticated
using (
  bucket_id = 'square-stories'
  and (storage.foldername(name))[1] = (select auth.uid())::text
);

drop function if exists public.create_square_story(text,text);

create or replace function public.create_square_story(
  p_image_path text,
  p_caption text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_story public.square_stories;
  v_caption text;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  if p_image_path is null or char_length(trim(p_image_path)) = 0 then
    raise exception 'image is required';
  end if;

  if char_length(p_image_path) > 512 or p_image_path not like v_uid::text || '/%' then
    raise exception 'invalid square story image path';
  end if;

  if not exists (
    select 1
    from storage.objects o
    where o.bucket_id = 'square-stories'
      and o.name = p_image_path
      and (storage.foldername(o.name))[1] = v_uid::text
  ) then
    raise exception 'square story image was not found';
  end if;

  v_caption := nullif(trim(coalesce(p_caption,'')), '');
  if v_caption is not null and char_length(v_caption) > 280 then
    raise exception 'caption must be 280 characters or fewer';
  end if;

  update public.square_stories
  set expires_at = least(expires_at, now())
  where user_id = v_uid
    and expires_at > now();

  insert into public.square_stories(user_id, image_path, image_url, caption)
  values(v_uid, p_image_path, null, v_caption)
  returning * into v_story;

  return jsonb_build_object(
    'ok', true,
    'story_id', v_story.id,
    'created_at', v_story.created_at,
    'expires_at', v_story.expires_at
  );
end;
$$;

revoke all on function public.create_square_story(text,text) from public, anon;
grant execute on function public.create_square_story(text,text) to authenticated;

create or replace function public.cast_square_story_vote(
  p_story_id bigint,
  p_value integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_owner uuid;
  v_expires_at timestamptz;
  v_old integer := 0;
  v_gain numeric;
  v_target_balance numeric;
  v_target_net numeric;
  v_target_tax numeric := 0;
  v_target_aura numeric;
  v_story_aura numeric;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  if not (p_value = any(array[-5,-1,0,1,5])) then
    raise exception 'square story vote must be -5, -1, 0, 1, or 5';
  end if;

  select user_id, expires_at
    into v_owner, v_expires_at
  from public.square_stories
  where id = p_story_id
  for update;

  if not found then
    raise exception 'story not found';
  end if;

  if v_expires_at <= now() then
    raise exception 'story has expired';
  end if;

  if v_owner = v_uid then
    raise exception 'cannot vote on your own square story';
  end if;

  select value
    into v_old
  from public.square_story_votes
  where story_id = p_story_id
    and voter_id = v_uid
  for update;

  if not found then
    v_old := 0;
  end if;

  if exists (
    select 1
    from public.square_story_votes
    where story_id = p_story_id
      and voter_id = v_uid
  ) then
    update public.square_story_votes
    set value = p_value, updated_at = now()
    where story_id = p_story_id
      and voter_id = v_uid;
  else
    insert into public.square_story_votes(story_id, voter_id, value)
    values(p_story_id, v_uid, p_value);
  end if;

  v_gain := p_value - v_old;

  update public.square_stories
  set aura = round((coalesce(aura,0) + v_gain)::numeric,1)
  where id = p_story_id
  returning aura into v_story_aura;

  select aura into v_target_balance
  from public.profiles
  where id = v_owner
  for update;

  v_target_net := v_gain;

  if v_gain > 0 and v_target_balance < 0 then
    v_target_tax := round((v_gain * public.clown_tax_rate(v_target_balance))::numeric,1);
    v_target_net := v_gain - v_target_tax;

    update public.tax_bucket
    set amount = round((coalesce(amount,0) + v_target_tax)::numeric,1)
    where id = 1;
  end if;

  if v_gain <> 0 then
    v_target_aura := public.apply_aura_delta_internal(
      v_owner,
      v_target_net,
      'square_story_vote',
      case
        when p_value = 0 then 'Aura Square story vote changed to 0'
        when p_value > 0 then '+' || p_value::text || ' vote on your Aura Square story'
        else p_value::text || ' vote on your Aura Square story'
      end
    );

    insert into public.vote_events(
      voter_id, target_user_id, source_type, old_value, new_value, delta
    )
    values(
      v_uid, v_owner, 'square_story', v_old, p_value, v_gain
    );
  else
    select aura into v_target_aura from public.profiles where id = v_owner;
  end if;

  return jsonb_build_object(
    'ok', true,
    'value', p_value,
    'story_delta', v_gain,
    'story_aura', v_story_aura,
    'target_aura', v_target_aura,
    'tax', v_target_tax
  );
end;
$$;

revoke all on function public.cast_square_story_vote(bigint,integer) from public, anon;
grant execute on function public.cast_square_story_vote(bigint,integer) to authenticated;
