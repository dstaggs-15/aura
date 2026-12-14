alter table public.square_games drop constraint square_games_game_type_check;
alter table public.square_games add constraint square_games_game_type_check check(game_type in ('rps','ttt','hangman','twenty'));
alter table public.square_games add column if not exists word_state jsonb not null default '{}'::jsonb;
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

  if p_game_type is null or p_game_type not in ('rps','ttt','hangman','twenty') then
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

  v_game_name := case p_game_type when 'ttt' then 'Tic Tac Toe' when 'hangman' then 'Hangman' when 'twenty' then '20 Questions' else 'Rock Paper Scissors' end;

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
$function$
;
CREATE OR REPLACE FUNCTION public.accept_square_game(p_game_id bigint, p_move text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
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

  if v_game.game_type='rps' and (p_move is null or p_move not in ('rock','paper','scissors')) then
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
        current_turn=case when v_game.game_type in ('hangman','twenty') then v_game.player2_id else v_game.player1_id end,
        updated_at=now()
    where id=p_game_id;

    insert into public.notifications(user_id,actor_id,type,game_id,message)
    values(
      v_game.player1_id,
      v_uid,
      'game_turn',
      p_game_id,
      coalesce(v_actor_name,'Your friend') || ' accepted your game challenge.'
    )
    returning id into v_notification_id;
  end if;

  return jsonb_build_object('ok',true,'game_id',p_game_id,'notification_id',v_notification_id);
end;
$function$
;
CREATE OR REPLACE FUNCTION public.list_square_games()
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_uid uuid := auth.uid();
  v_games jsonb;
begin
  if v_uid is null or not public.is_aura_member() then
    raise exception 'not authorized';
  end if;

  select coalesce(jsonb_agg(
    jsonb_build_object(
      'id',g.id,
      'game_type',g.game_type,
      'wager',g.wager,
      'status',g.status,
      'role',case when g.player1_id=v_uid then 'challenger' else 'opponent' end,
      'opponent_id',case when g.player1_id=v_uid then g.player2_id else g.player1_id end,
      'opponent_username',case when g.player1_id=v_uid then p2.username else p1.username end,
      'board',case when g.game_type='ttt' then to_jsonb(g.board) else null end,
      'your_turn',g.status='active' and g.current_turn=v_uid,
      'winner_id',case when g.status='finished' then g.winner_id else null end,
      'result',case when g.status in ('finished','cancelled') then g.result else null end,
      'your_move',case
        when g.game_type='rps' and g.player1_id=v_uid then g.player1_move
        when g.game_type='rps' and g.player2_id=v_uid and g.status='finished' then g.player2_move
        else null end,
      'opponent_move',case
        when g.game_type='rps' and g.status='finished' and g.player1_id=v_uid then g.player2_move
        when g.game_type='rps' and g.status='finished' and g.player2_id=v_uid then g.player1_move
        else null end,
      'word_state',case when g.game_type in ('hangman','twenty') then g.word_state else null end,
'secret',case when g.game_type in ('hangman','twenty') and (g.player1_id=v_uid or g.status='finished') then g.player1_move else null end,
'masked',case when g.game_type='hangman' then (select string_agg(case when strpos(coalesce(g.word_state->>'letters',''),substr(g.player1_move,i,1))>0 then substr(g.player1_move,i,1) else '_' end,' ' order by i) from generate_series(1,length(g.player1_move)) i) else null end,
'created_at',g.created_at,
      'updated_at',g.updated_at
    )
    order by
      case g.status when 'active' then 0 when 'pending' then 1 when 'finished' then 2 else 3 end,
      g.updated_at desc
  ),'[]'::jsonb)
  into v_games
  from public.square_games g
  join public.profiles p1 on p1.id=g.player1_id
  join public.profiles p2 on p2.id=g.player2_id
  where g.player1_id=v_uid or g.player2_id=v_uid;

  return v_games;
end;
$function$
;
CREATE OR REPLACE FUNCTION public.expire_square_games()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare
  v_game record;
  v_count integer := 0;
begin
  for v_game in
    select *
    from public.square_games
    where status='pending'
      and created_at < now() - interval '24 hours'
    order by id
    for update
  loop
    perform public.apply_aura_delta_internal(
      v_game.player1_id,v_game.wager,'game_refund',
      'Expired Aura Square game wager refund'
    );

    update public.square_games
    set status='cancelled',result='expired',resolved_at=now(),updated_at=now()
    where id=v_game.id;

    v_count := v_count + 1;
  end loop;

  for v_game in select * from public.square_games where game_type in ('hangman','twenty') and status='active' and updated_at < now()-interval '7 days' order by id for update loop
    perform public.settle_square_game_internal(v_game.id,null,'draw');
    v_count:=v_count+1;
  end loop;
  -- Game history is only useful in the UI for a short period. Prune old resolved
  -- rows automatically so this feature stays negligible on the Free plan.
  delete from public.square_games
  where status in ('finished','cancelled')
    and coalesce(resolved_at,updated_at) < now() - interval '30 days';

  return v_count;
end;
$function$
;
create or replace function public.play_word_game(p_game_id bigint,p_action text,p_text text) returns jsonb language plpgsql security definer set search_path=public as $$
declare u uuid:=auth.uid(); g public.square_games; s jsonb; letters text; wrong int; n int; x text:=lower(trim(p_text)); winner uuid; done boolean:=false; next_turn uuid; nid bigint; history jsonb;
begin
 if u is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 select * into g from public.square_games where id=p_game_id for update;
 if not found or g.status<>'active' or g.game_type not in ('hangman','twenty') or u not in (g.player1_id,g.player2_id) or g.current_turn is distinct from u then raise exception 'Not your turn'; end if;
 if x is null or length(x)=0 or length(x)>160 then raise exception 'Enter a valid move'; end if;
 s:=g.word_state;
 if g.game_type='hangman' then
  if u<>g.player2_id or p_action is distinct from 'letter' or x !~ '^[a-z]$' then raise exception 'Choose one letter'; end if;
  letters:=coalesce(s->>'letters',''); wrong:=coalesce((s->>'wrong')::int,0);
  if strpos(letters,x)>0 then raise exception 'Letter already guessed'; end if;
  letters:=letters||x;
  if strpos(g.player1_move,x)=0 then wrong:=wrong+1; end if;
  s:=jsonb_build_object('letters',letters,'wrong',wrong);
  if translate(g.player1_move,letters,'')='' then done:=true; winner:=g.player2_id;
  elsif wrong>=6 then done:=true; winner:=g.player1_id; end if;
  next_turn:=g.player2_id;
 else
  n:=coalesce((s->>'count')::int,0); history:=coalesce(s->'history','[]'::jsonb);
  if u=g.player2_id and p_action in ('question','guess') then
   if n>=20 then raise exception 'No questions remaining'; end if;
   n:=n+1;
   if p_action='guess' then
    history:=history||jsonb_build_array(jsonb_build_object('question',x,'answer',case when x=g.player1_move then 'Correct!' else 'Incorrect guess' end));
    if x=g.player1_move then done:=true; winner:=g.player2_id; elsif n>=20 then done:=true; winner:=g.player1_id; end if;
    next_turn:=g.player2_id;
   else history:=history||jsonb_build_array(jsonb_build_object('question',x,'answer',null)); next_turn:=g.player1_id; end if;
  elsif u=g.player1_id and p_action='answer' and x in ('yes','no','unknown') and jsonb_array_length(history)>0 and history->(jsonb_array_length(history)-1)->>'answer' is null then
   history:=jsonb_set(history,array[(jsonb_array_length(history)-1)::text,'answer'],to_jsonb(x));
   next_turn:=g.player2_id;
   if n>=20 then done:=true; winner:=g.player1_id; end if;
  else raise exception 'Invalid question or answer'; end if;
  s:=jsonb_build_object('count',n,'history',history);
 end if;
 update public.square_games set word_state=s,current_turn=next_turn,updated_at=now() where id=g.id;
 if done then perform public.settle_square_game_internal(g.id,winner,'win');
 elsif next_turn<>u then insert into public.notifications(user_id,actor_id,type,game_id,message) values(next_turn,u,'game_turn',g.id,'Your word game is ready for your next turn.') returning id into nid; end if;
 return jsonb_build_object('ok',true,'notification_id',nid);
end;$$;
revoke all on function public.play_word_game(bigint,text,text) from public,anon;
grant execute on function public.play_word_game(bigint,text,text) to authenticated;