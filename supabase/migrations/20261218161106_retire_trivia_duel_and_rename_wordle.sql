begin;
-- Retire Trivia Duel without deleting any historic game or trophy records.
set local lock_timeout = '5s';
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
-- Lock out concurrent challenges during the retirement. Release escrow for any
-- match opened between deployment preparation and this transaction.
lock table public.square_games in access exclusive mode;
do $retire$
declare g record;
begin
  for g in select * from public.square_games where game_type='trivia' and status in ('pending','active') order by id for update loop
    perform public.apply_aura_delta_internal(g.player1_id,g.wager,'game_refund','Trivia Duel retired — wager refunded');
    if g.status='active' then
      perform public.apply_aura_delta_internal(g.player2_id,g.wager,'game_refund','Trivia Duel retired — wager refunded');
    end if;
    update public.square_games set status='cancelled',result='retired',winner_id=null,current_turn=null,resolved_at=now(),updated_at=now() where id=g.id;
    update public.notifications set read_at=coalesce(read_at,now()) where game_id=g.id and type in ('game_challenge','game_turn');
  end loop;
end $retire$;
alter table public.square_games add constraint square_games_trivia_retired_check
  check (game_type <> 'trivia' or status in ('finished','cancelled'));
-- Only rename the future prize description; payout mechanics are unchanged.
CREATE OR REPLACE FUNCTION aura_private.finish_word_round(d date, winner uuid)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
declare r aura_private.word_rounds; pay numeric:=0;
begin
 select * into r from aura_private.word_rounds where day=d for update;
 if not found or r.status='settled' then return; end if;
 if winner is not null and exists(select 1 from public.profiles where id=winner and is_member) then
   if r.prize_reserved=20 then
     perform public.apply_aura_delta_internal(winner,20,'daily_word_prize','Daily Wordle? champion');
     pay:=20;
   end if;
 else
   winner:=null;
   if r.prize_reserved>0 then update public.tax_bucket set amount=amount+r.prize_reserved where id=1; end if;
 end if;
 update aura_private.word_rounds set status='settled',winner_id=winner,prize_paid=pay,prize_reserved=0,settled_at=now(),tie_moves='{}',tie_ids='{}',tie_deadline=null where day=d;
end $function$;
commit;

