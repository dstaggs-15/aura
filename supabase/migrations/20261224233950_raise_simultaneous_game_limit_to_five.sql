CREATE OR REPLACE FUNCTION public.create_square_game(p_opponent_id uuid, p_game_type text, p_wager numeric, p_move text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_balance numeric;
  v_game_id bigint;
  v_actor_name text;
  v_game_name text;
  v_notification_id bigint;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  if p_opponent_id is null or p_opponent_id = v_uid then
    raise exception 'choose a friend to play';
  end if;

  if p_game_type is null or p_game_type not in ('rps','ttt','hangman','twenty','four','checkers','fleet') then
    raise exception 'choose a valid game';
  end if;

  if p_wager is null or p_wager < 1 or p_wager > 100 or p_wager <> trunc(p_wager) then
    raise exception 'wager must be a whole number from 1 to 100 Aura';
  end if;

  if not exists (
    select 1 from public.friendships f
    where f.status='accepted'
      and (
        (f.requester_id=v_uid and f.addressee_id=p_opponent_id)
        or
        (f.requester_id=p_opponent_id and f.addressee_id=v_uid)
      )
  ) then
    raise exception 'you can only challenge friends';
  end if;

  if p_game_type='rps' and p_move not in ('rock','paper','scissors') then
    raise exception 'choose rock, paper, or scissors';
  end if;

  if p_game_type='hangman' and (p_move is null or lower(trim(p_move)) !~ '^[a-z]{4,20}$') then raise exception 'Choose a word of 4–20 letters'; end if;
  if p_game_type='twenty' and (p_move is null or lower(trim(p_move)) !~ '^[a-z0-9][a-z0-9 -]{1,59}$') then raise exception 'Choose an answer of 2–60 letters or numbers'; end if;
  if p_game_type='rps' and p_move is null then raise exception 'Choose a move'; end if;
  -- Serialize challenges involving either player so concurrent requests cannot
  -- exceed the five-slot limit. Acquire locks in a consistent order.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('aura-game-slots:' || least(v_uid,p_opponent_id)::text,0));
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended('aura-game-slots:' || greatest(v_uid,p_opponent_id)::text,0));

  if (
    select count(*) from public.square_games g
    where g.status in ('pending','active')
      and (g.player1_id=v_uid or g.player2_id=v_uid)
  ) >= 5 then
    raise exception 'You already have 5 active or pending games. Finish or cancel one first.';
  end if;

  if (
    select count(*) from public.square_games g
    where g.status in ('pending','active')
      and (g.player1_id=p_opponent_id or g.player2_id=p_opponent_id)
  ) >= 5 then
    raise exception 'Your friend already has 5 active or pending games. Try again when a slot opens.';
  end if;

  if exists (
    select 1 from public.square_games g
    where g.status in ('pending','active')
      and g.game_type=p_game_type
      and (
        (g.player1_id=v_uid and g.player2_id=p_opponent_id)
        or
        (g.player1_id=p_opponent_id and g.player2_id=v_uid)
      )
  ) then
    raise exception 'you already have this game open with that friend';
  end if;

  select aura, username into v_balance, v_actor_name
  from public.profiles
  where id=v_uid
  for update;

  if coalesce(v_balance,0) < p_wager then
    raise exception 'not enough Aura for that wager';
  end if;

  perform public.apply_aura_delta_internal(
    v_uid, -p_wager, 'game_escrow',
    'Aura Square game wager held in escrow'
  );

  insert into public.square_games(
    game_type,player1_id,player2_id,wager,player1_move
  )
  values(
    p_game_type,v_uid,p_opponent_id,p_wager,
    case when p_game_type in ('rps','hangman','twenty') then lower(trim(p_move)) else null end
  )
  returning id into v_game_id;

  v_game_name := case p_game_type when 'ttt' then 'Tic Tac Toe' when 'hangman' then 'Hangman' when 'twenty' then '20 Questions' when 'four' then 'Four in a Row' when 'checkers' then 'Checkers' when 'fleet' then 'Fleet Hunt' else 'Rock Paper Scissors' end;

  insert into public.notifications(user_id,actor_id,type,game_id,message)
  values(
    p_opponent_id,
    v_uid,
    'game_challenge',
    v_game_id,
    coalesce(v_actor_name,'A friend') || ' challenged you to ' || v_game_name || ' for ' || trim(to_char(p_wager,'FM999999990')) || ' Aura.'
  )
  returning id into v_notification_id;

  return jsonb_build_object('ok',true,'game_id',v_game_id,'notification_id',v_notification_id);
end;
$function$;
