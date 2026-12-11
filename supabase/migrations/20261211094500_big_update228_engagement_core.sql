-- BIG UPDATE228: lightweight engagement layer for Aura Square.
-- Designed for Supabase Free: tiny relational state, no new realtime tables.

alter table public.aura_citizens
  add column if not exists cosmetics jsonb not null default '{}'::jsonb;

create table if not exists public.aura_shop_inventory (
  user_id uuid not null references public.profiles(id) on delete cascade,
  item_key text not null,
  purchased_at timestamptz not null default now(),
  primary key (user_id, item_key)
);

alter table public.aura_shop_inventory enable row level security;
revoke insert, update, delete on public.aura_shop_inventory from anon, authenticated;
grant select on public.aura_shop_inventory to authenticated;

drop policy if exists aura_shop_inventory_own_read on public.aura_shop_inventory;
create policy aura_shop_inventory_own_read
on public.aura_shop_inventory
for select to authenticated
using ((select auth.uid()) = user_id and public.is_aura_member());

create table if not exists public.quest_claims (
  user_id uuid not null references public.profiles(id) on delete cascade,
  quest_key text not null,
  period_start date not null,
  reward numeric not null,
  claimed_at timestamptz not null default now(),
  primary key (user_id, quest_key, period_start)
);

alter table public.quest_claims enable row level security;
revoke insert, update, delete on public.quest_claims from anon, authenticated;
grant select on public.quest_claims to authenticated;

drop policy if exists quest_claims_own_read on public.quest_claims;
create policy quest_claims_own_read
on public.quest_claims
for select to authenticated
using ((select auth.uid()) = user_id and public.is_aura_member());

create table if not exists public.friend_streaks (
  friend_low uuid not null references public.profiles(id) on delete cascade,
  friend_high uuid not null references public.profiles(id) on delete cascade,
  streak_count integer not null default 0,
  best_streak integer not null default 0,
  last_interaction_date date,
  updated_at timestamptz not null default now(),
  primary key (friend_low, friend_high),
  constraint friend_streak_order check (friend_low < friend_high),
  constraint friend_streak_nonnegative check (streak_count >= 0 and best_streak >= 0)
);

alter table public.friend_streaks enable row level security;
revoke insert, update, delete on public.friend_streaks from anon, authenticated;
grant select on public.friend_streaks to authenticated;

drop policy if exists friend_streaks_member_read on public.friend_streaks;
create policy friend_streaks_member_read
on public.friend_streaks
for select to authenticated
using (
  public.is_aura_member()
  and ((select auth.uid()) = friend_low or (select auth.uid()) = friend_high)
);

create or replace function public.record_friend_interaction_internal(
  p_user_a uuid,
  p_user_b uuid
)
returns void
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_low uuid;
  v_high uuid;
  v_today date := timezone('America/Chicago', now())::date;
  v_row public.friend_streaks;
  v_next integer;
begin
  if p_user_a is null or p_user_b is null or p_user_a = p_user_b then
    return;
  end if;

  if not exists (
    select 1 from public.friendships f
    where f.status = 'accepted'
      and (
        (f.requester_id = p_user_a and f.addressee_id = p_user_b)
        or
        (f.requester_id = p_user_b and f.addressee_id = p_user_a)
      )
  ) then
    return;
  end if;

  v_low := least(p_user_a, p_user_b);
  v_high := greatest(p_user_a, p_user_b);

  select * into v_row
  from public.friend_streaks
  where friend_low = v_low and friend_high = v_high
  for update;

  if not found then
    insert into public.friend_streaks(
      friend_low, friend_high, streak_count, best_streak, last_interaction_date
    )
    values(v_low, v_high, 1, 1, v_today)
    on conflict do nothing;
    return;
  end if;

  if v_row.last_interaction_date = v_today then
    return;
  end if;

  if v_row.last_interaction_date = v_today - 1 then
    v_next := v_row.streak_count + 1;
  else
    v_next := 1;
  end if;

  update public.friend_streaks
  set streak_count = v_next,
      best_streak = greatest(best_streak, v_next),
      last_interaction_date = v_today,
      updated_at = now()
  where friend_low = v_low and friend_high = v_high;
end;
$function$;

revoke all on function public.record_friend_interaction_internal(uuid,uuid) from public, anon, authenticated;

create or replace function public.friend_streak_from_letter()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  perform public.record_friend_interaction_internal(new.sender_id, new.recipient_id);
  return new;
end;
$function$;

create or replace function public.friend_streak_from_vote_event()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if new.source_type in ('post','profile','square_story') then
    perform public.record_friend_interaction_internal(new.voter_id, new.target_user_id);
  end if;
  return new;
end;
$function$;

create or replace function public.friend_streak_from_comment()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_owner uuid;
begin
  select p.user_id into v_owner from public.posts p where p.id = new.post_id;
  perform public.record_friend_interaction_internal(new.user_id, v_owner);
  return new;
end;
$function$;

revoke all on function public.friend_streak_from_letter() from public, anon, authenticated;
revoke all on function public.friend_streak_from_vote_event() from public, anon, authenticated;
revoke all on function public.friend_streak_from_comment() from public, anon, authenticated;

drop trigger if exists friend_streak_letter_trigger on public.aura_letters;
create trigger friend_streak_letter_trigger
after insert on public.aura_letters
for each row execute function public.friend_streak_from_letter();

drop trigger if exists friend_streak_vote_trigger on public.vote_events;
create trigger friend_streak_vote_trigger
after insert on public.vote_events
for each row execute function public.friend_streak_from_vote_event();

drop trigger if exists friend_streak_comment_trigger on public.comments;
create trigger friend_streak_comment_trigger
after insert on public.comments
for each row execute function public.friend_streak_from_comment();

create or replace function public.buy_aura_shop_item(p_item_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := auth.uid();
  v_price numeric;
  v_name text;
  v_balance numeric;
  v_new_balance numeric;
  v_pool numeric;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  select x.price, x.name
  into v_price, v_name
  from (values
    ('hat_beanie', 25::numeric, 'Beanie'),
    ('bubble_blue', 40::numeric, 'Blue Speech Bubble'),
    ('trail_sparkle', 75::numeric, 'Sparkle Trail'),
    ('nameplate_gold', 120::numeric, 'Gold Nameplate'),
    ('walk_float', 180::numeric, 'Float Walk'),
    ('hat_halo', 250::numeric, 'Halo'),
    ('trail_fire', 400::numeric, 'Fire Trail'),
    ('nameplate_legend', 1000::numeric, 'Legend Nameplate')
  ) as x(item_key, price, name)
  where x.item_key = p_item_key;

  if v_price is null then
    raise exception 'shop item not found';
  end if;

  if exists (
    select 1 from public.aura_shop_inventory
    where user_id = v_uid and item_key = p_item_key
  ) then
    raise exception 'you already own this item';
  end if;

  select aura into v_balance
  from public.profiles
  where id = v_uid
  for update;

  if coalesce(v_balance,0) < v_price then
    raise exception 'not enough Aura';
  end if;

  v_new_balance := public.apply_aura_delta_internal(
    v_uid,
    -v_price,
    'shop_purchase',
    'Bought ' || v_name || ' from Aura Shop'
  );

  insert into public.aura_shop_inventory(user_id,item_key)
  values(v_uid,p_item_key);

  update public.tax_bucket
  set amount = round((coalesce(amount,0) + v_price)::numeric,1)
  where id = 1
  returning amount into v_pool;

  return jsonb_build_object(
    'ok', true,
    'item_key', p_item_key,
    'item_name', v_name,
    'price', v_price,
    'balance_after', v_new_balance,
    'weekly_pool', v_pool
  );
end;
$function$;

revoke all on function public.buy_aura_shop_item(text) from public, anon;
grant execute on function public.buy_aura_shop_item(text) to authenticated;

create or replace function public.equip_aura_shop_item(
  p_category text,
  p_item_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := auth.uid();
  v_expected_category text;
  v_cosmetics jsonb;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  if p_category not in ('hat','bubble','trail','nameplate','walk') then
    raise exception 'invalid cosmetic category';
  end if;

  if not exists(select 1 from public.aura_citizens where user_id = v_uid) then
    raise exception 'customize your Aura before equipping shop items';
  end if;

  if p_item_key is not null then
    select case
      when p_item_key in ('hat_beanie','hat_halo') then 'hat'
      when p_item_key in ('bubble_blue') then 'bubble'
      when p_item_key in ('trail_sparkle','trail_fire') then 'trail'
      when p_item_key in ('nameplate_gold','nameplate_legend') then 'nameplate'
      when p_item_key in ('walk_float') then 'walk'
      else null
    end into v_expected_category;

    if v_expected_category is null or v_expected_category <> p_category then
      raise exception 'that item does not fit this slot';
    end if;

    if not exists (
      select 1 from public.aura_shop_inventory
      where user_id = v_uid and item_key = p_item_key
    ) then
      raise exception 'you do not own this item';
    end if;
  end if;

  update public.aura_citizens
  set cosmetics = jsonb_set(
        coalesce(cosmetics,'{}'::jsonb),
        array[p_category],
        to_jsonb(p_item_key),
        true
      ),
      updated_at = now()
  where user_id = v_uid
  returning cosmetics into v_cosmetics;

  return jsonb_build_object('ok',true,'cosmetics',v_cosmetics);
end;
$function$;

revoke all on function public.equip_aura_shop_item(text,text) from public, anon;
grant execute on function public.equip_aura_shop_item(text,text) to authenticated;

create or replace function public.get_aura_quest_state()
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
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
    and ve.source_type in ('post','profile','square_story')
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

  select coalesce(array_agg(q.quest_key), '{}'::text[])
  into v_claimed
  from public.quest_claims q
  where q.user_id = v_uid
    and (
      (q.quest_key like 'daily_%' and q.period_start = v_today)
      or
      (q.quest_key like 'weekly_%' and q.period_start = v_week)
    );

  return jsonb_build_object(
    'today', v_today,
    'week_start', v_week,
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

revoke all on function public.get_aura_quest_state() from public, anon;
grant execute on function public.get_aura_quest_state() to authenticated;

create or replace function public.claim_aura_quest(p_quest_key text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := auth.uid();
  v_state jsonb;
  v_quest jsonb;
  v_period_start date;
  v_reward numeric;
  v_new_balance numeric;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  v_state := public.get_aura_quest_state();

  select q.value
  into v_quest
  from jsonb_array_elements(
    case
      when p_quest_key like 'daily_%' then v_state->'daily'
      when p_quest_key like 'weekly_%' then v_state->'weekly'
      else '[]'::jsonb
    end
  ) q(value)
  where q.value->>'key' = p_quest_key;

  if v_quest is null then
    raise exception 'quest not found';
  end if;

  if not coalesce((v_quest->>'completed')::boolean,false) then
    raise exception 'quest is not complete yet';
  end if;

  if coalesce((v_quest->>'claimed')::boolean,false) then
    raise exception 'quest reward already claimed';
  end if;

  v_period_start := case
    when p_quest_key like 'daily_%' then (v_state->>'today')::date
    else (v_state->>'week_start')::date
  end;

  v_reward := (v_quest->>'reward')::numeric;

  insert into public.quest_claims(user_id,quest_key,period_start,reward)
  values(v_uid,p_quest_key,v_period_start,v_reward);

  v_new_balance := public.apply_aura_delta_internal(
    v_uid,
    v_reward,
    'quest_reward',
    'Completed Aura quest: ' || (v_quest->>'title')
  );

  return jsonb_build_object(
    'ok',true,
    'quest_key',p_quest_key,
    'reward',v_reward,
    'balance_after',v_new_balance
  );
end;
$function$;

revoke all on function public.claim_aura_quest(text) from public, anon;
grant execute on function public.claim_aura_quest(text) to authenticated;

comment on table public.aura_shop_inventory is
  'BIG UPDATE228 permanent cosmetic purchases. Catalog is server-validated and tiny.';
comment on table public.quest_claims is
  'BIG UPDATE228 quest reward claims; progress is derived from existing activity tables.';
comment on table public.friend_streaks is
  'BIG UPDATE228 one compact row per interacting friendship, updated at most once per day.';
