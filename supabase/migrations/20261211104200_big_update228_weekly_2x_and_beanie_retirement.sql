-- BIG UPDATE228 polish: retire Beanie server-side and add the all-weekly 2x quest bonus.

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
      when p_item_key = 'hat_halo' then 'hat'
      when p_item_key = 'bubble_blue' then 'bubble'
      when p_item_key in ('trail_sparkle','trail_fire') then 'trail'
      when p_item_key in ('nameplate_gold','nameplate_legend') then 'nameplate'
      when p_item_key = 'walk_float' then 'walk'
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
  v_bonus_reward numeric := 0;
  v_new_balance numeric;
  v_bonus_inserted text;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  v_state := public.get_aura_quest_state();

  if p_quest_key = 'weekly_all3_bonus' then
    if not coalesce((v_state->>'weekly_all_complete')::boolean,false) then
      raise exception 'finish all 3 weekly goals first';
    end if;

    if coalesce((v_state->>'weekly_bonus_claimed')::boolean,false) then
      raise exception 'weekly 2x bonus already claimed';
    end if;

    v_period_start := (v_state->>'week_start')::date;
    v_reward := (v_state->>'weekly_bonus_reward')::numeric;

    insert into public.quest_claims(user_id,quest_key,period_start,reward)
    values(v_uid,'weekly_all3_bonus',v_period_start,v_reward);

    v_new_balance := public.apply_aura_delta_internal(
      v_uid,
      v_reward,
      'quest_reward',
      'Completed all weekly Aura quests: 2x bonus'
    );

    return jsonb_build_object(
      'ok',true,
      'quest_key',p_quest_key,
      'reward',v_reward,
      'bonus_reward',0,
      'balance_after',v_new_balance
    );
  end if;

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

  if p_quest_key like 'weekly_%'
     and coalesce((v_state->>'weekly_all_complete')::boolean,false)
     and not coalesce((v_state->>'weekly_bonus_claimed')::boolean,false)
  then
    insert into public.quest_claims(user_id,quest_key,period_start,reward)
    values(v_uid,'weekly_all3_bonus',(v_state->>'week_start')::date,(v_state->>'weekly_bonus_reward')::numeric)
    on conflict do nothing
    returning quest_key into v_bonus_inserted;

    if v_bonus_inserted is not null then
      v_bonus_reward := (v_state->>'weekly_bonus_reward')::numeric;
      v_new_balance := public.apply_aura_delta_internal(
        v_uid,
        v_bonus_reward,
        'quest_reward',
        'Completed all weekly Aura quests: 2x bonus'
      );
    end if;
  end if;

  return jsonb_build_object(
    'ok',true,
    'quest_key',p_quest_key,
    'reward',v_reward,
    'bonus_reward',v_bonus_reward,
    'balance_after',v_new_balance
  );
end;
$function$;

revoke all on function public.claim_aura_quest(text) from public, anon;
grant execute on function public.claim_aura_quest(text) to authenticated;
