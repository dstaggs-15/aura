-- Hashtags + game notifications.

alter table public.notifications
  add column if not exists game_id bigint references public.square_games(id) on delete set null;

alter table public.notifications
  add column if not exists push_sent_at timestamptz;

create index if not exists notifications_user_game_unread_idx
  on public.notifications(user_id, read_at, created_at desc)
  where type in ('game_challenge','game_turn');

do $block$
begin
  if not exists (
    select 1
    from pg_publication_tables
    where pubname='supabase_realtime'
      and schemaname='public'
      and tablename='notifications'
  ) then
    alter publication supabase_realtime add table public.notifications;
  end if;
end;
$block$;

create or replace function public.create_square_game(
  p_opponent_id uuid,
  p_game_type text,
  p_wager numeric,
  p_move text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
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

  if p_game_type not in ('rps','ttt') then
    raise exception 'game must be rock paper scissors or tic tac toe';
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

  if (
    select count(*) from public.square_games g
    where g.status in ('pending','active')
      and (g.player1_id=v_uid or g.player2_id=v_uid)
  ) >= 3 then
    raise exception 'finish or cancel one of your current games first';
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
    case when p_game_type='rps' then p_move else null end
  )
  returning id into v_game_id;

  v_game_name := case when p_game_type='ttt' then 'Tic Tac Toe' else 'Rock Paper Scissors' end;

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

revoke all on function public.create_square_game(uuid,text,numeric,text) from public, anon;
grant execute on function public.create_square_game(uuid,text,numeric,text) to authenticated;

create or replace function public.accept_square_game(
  p_game_id bigint,
  p_move text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := auth.uid();
  v_game public.square_games;
  v_balance numeric;
  v_winner uuid;
  v_result text;
  v_actor_name text;
  v_notification_id bigint;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  select * into v_game
  from public.square_games
  where id=p_game_id
  for update;

  if not found or v_game.status <> 'pending' then
    raise exception 'challenge is no longer available';
  end if;

  if v_game.player2_id <> v_uid then
    raise exception 'this challenge is not for you';
  end if;

  if v_game.created_at < now() - interval '24 hours' then
    raise exception 'challenge expired';
  end if;

  if v_game.game_type='rps' and p_move not in ('rock','paper','scissors') then
    raise exception 'choose rock, paper, or scissors';
  end if;

  select aura, username into v_balance, v_actor_name
  from public.profiles
  where id=v_uid
  for update;

  if coalesce(v_balance,0) < v_game.wager then
    raise exception 'not enough Aura for that wager';
  end if;

  perform public.apply_aura_delta_internal(
    v_uid,-v_game.wager,'game_escrow',
    'Aura Square game wager held in escrow'
  );

  if v_game.game_type='rps' then
    update public.square_games
    set player2_move=p_move,updated_at=now()
    where id=p_game_id;

    if v_game.player1_move = p_move then
      v_winner := null;
      v_result := 'draw';
    elsif
      (v_game.player1_move='rock' and p_move='scissors')
      or (v_game.player1_move='paper' and p_move='rock')
      or (v_game.player1_move='scissors' and p_move='paper')
    then
      v_winner := v_game.player1_id;
      v_result := 'player1';
    else
      v_winner := v_game.player2_id;
      v_result := 'player2';
    end if;

    perform public.settle_square_game_internal(p_game_id,v_winner,v_result);
  else
    update public.square_games
    set status='active',
        current_turn=v_game.player1_id,
        updated_at=now()
    where id=p_game_id;

    insert into public.notifications(user_id,actor_id,type,game_id,message)
    values(
      v_game.player1_id,
      v_uid,
      'game_turn',
      p_game_id,
      coalesce(v_actor_name,'Your friend') || ' accepted your Tic Tac Toe challenge. It is your turn.'
    )
    returning id into v_notification_id;
  end if;

  return jsonb_build_object('ok',true,'game_id',p_game_id,'notification_id',v_notification_id);
end;
$function$;

revoke all on function public.accept_square_game(bigint,text) from public, anon;
grant execute on function public.accept_square_game(bigint,text) to authenticated;

create or replace function public.play_ttt_move(
  p_game_id bigint,
  p_cell integer
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $function$
declare
  v_uid uuid := auth.uid();
  v_game public.square_games;
  v_board text[];
  v_mark text;
  v_winner uuid;
  v_other uuid;
  v_win boolean := false;
  v_lines integer[][] := array[
    array[1,2,3],array[4,5,6],array[7,8,9],
    array[1,4,7],array[2,5,8],array[3,6,9],
    array[1,5,9],array[3,5,7]
  ];
  v_line integer[];
  v_actor_name text;
  v_notification_id bigint;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  if p_cell < 1 or p_cell > 9 then
    raise exception 'choose a valid square';
  end if;

  select * into v_game
  from public.square_games
  where id=p_game_id
  for update;

  if not found or v_game.game_type <> 'ttt' or v_game.status <> 'active' then
    raise exception 'tic tac toe game is not active';
  end if;

  if v_game.current_turn <> v_uid then
    raise exception 'wait for your turn';
  end if;

  if v_uid not in (v_game.player1_id,v_game.player2_id) then
    raise exception 'you are not in this game';
  end if;

  v_board := v_game.board;
  if coalesce(v_board[p_cell],'') <> '' then
    raise exception 'that square is already taken';
  end if;

  v_mark := case when v_uid=v_game.player1_id then 'X' else 'O' end;
  v_board[p_cell] := v_mark;

  foreach v_line slice 1 in array v_lines
  loop
    if v_board[v_line[1]]=v_mark
       and v_board[v_line[2]]=v_mark
       and v_board[v_line[3]]=v_mark
    then
      v_win := true;
      exit;
    end if;
  end loop;

  v_other := case when v_uid=v_game.player1_id then v_game.player2_id else v_game.player1_id end;

  update public.square_games
  set board=v_board,
      current_turn=case when v_win or array_position(v_board,'') is null then null else v_other end,
      updated_at=now()
  where id=p_game_id;

  if v_win then
    v_winner := v_uid;
    perform public.settle_square_game_internal(p_game_id,v_winner,'win');
  elsif array_position(v_board,'') is null then
    perform public.settle_square_game_internal(p_game_id,null,'draw');
  else
    select username into v_actor_name from public.profiles where id=v_uid;

    insert into public.notifications(user_id,actor_id,type,game_id,message)
    values(
      v_other,
      v_uid,
      'game_turn',
      p_game_id,
      coalesce(v_actor_name,'Your friend') || ' made a Tic Tac Toe move. It is your turn.'
    )
    returning id into v_notification_id;
  end if;

  return jsonb_build_object('ok',true,'game_id',p_game_id,'board',v_board,'notification_id',v_notification_id);
end;
$function$;

revoke all on function public.play_ttt_move(bigint,integer) from public, anon;
grant execute on function public.play_ttt_move(bigint,integer) to authenticated;
