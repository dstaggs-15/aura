begin;
create schema if not exists aura_private;
revoke all on schema aura_private from public,anon,authenticated;
alter table public.square_games drop constraint square_games_game_type_check;
alter table public.square_games add constraint square_games_game_type_check check(game_type in ('rps','ttt','hangman','twenty','four','checkers','trivia','fleet'));
alter table public.square_game_records drop constraint square_game_records_game_type_check;
alter table public.square_game_records add constraint square_game_records_game_type_check check(game_type in ('rps','ttt','hangman','twenty','four','checkers','trivia','fleet'));
alter table public.square_game_opponent_records drop constraint square_game_opponent_records_game_type_check;
alter table public.square_game_opponent_records add constraint square_game_opponent_records_game_type_check check(game_type in ('rps','ttt','hangman','twenty','four','checkers','trivia','fleet'));

create function aura_private.arcade_array(j jsonb) returns integer[] language sql immutable set search_path='' as $$
 select coalesce(array_agg(x::integer order by n),'{}') from jsonb_array_elements_text(j) with ordinality a(x,n)
$$;

create function aura_private.fleet_board() returns integer[] language plpgsql volatile set search_path='' as $$
declare b integer[]:=array_fill(0,array[36]); ship int; length int; start_cell int; horizontal bool; i int; pos int; tries int; cells int[]; ok bool;
begin
 for ship in 1..3 loop
   length:=case when ship=1 then 3 else 2 end;
   for tries in 1..200 loop
     ok:=false; cells:='{}';
     start_cell:=floor(random()*36)::int; horizontal:=random()<0.5;
     if horizontal and start_cell%6+length>6 or not horizontal and start_cell/6+length>6 then continue; end if;
     cells:='{}'; ok:=true;
     for i in 0..length-1 loop
       pos:=start_cell+case when horizontal then i else i*6 end+1;
       if b[pos]<>0 then ok:=false; exit; end if;
       cells:=array_append(cells,pos);
     end loop;
     if ok then exit; end if;
   end loop;
   if not ok or cardinality(cells)<>length then raise exception 'Could not deploy fleet; try again'; end if;
   foreach pos in array cells loop b[pos]:=ship; end loop;
 end loop;
 return b;
end $$;

create function aura_private.checkers_moves(b integer[],side integer,forced integer default null) returns integer[] language plpgsql immutable set search_path='' as $$
declare captures integer[]:='{}'; steps integer[]:='{}'; src int; dest int; mid int; rr int; cc int; dr int; dc int; nr int; nc int; piece int;
begin
 for src in 1..64 loop
   if forced is not null and forced<>src then continue; end if;
   piece:=b[src]; if piece not in (side,side+2) then continue; end if;
   rr:=(src-1)/8; cc:=(src-1)%8;
   foreach dr in array array[-1,1] loop
     if piece=side and dr<>(case when side=1 then -1 else 1 end) then continue; end if;
     foreach dc in array array[-1,1] loop
       nr:=rr+dr; nc:=cc+dc;
       if nr not between 0 and 7 or nc not between 0 and 7 then continue; end if;
       mid:=nr*8+nc+1;
       if b[mid]=0 and forced is null then steps:=array_append(steps,(src-1)*64+mid-1); end if;
       nr:=nr+dr; nc:=nc+dc;
       if nr not between 0 and 7 or nc not between 0 and 7 then continue; end if;
       dest:=nr*8+nc+1;
       if b[mid] in (3-side,5-side) and b[dest]=0 then captures:=array_append(captures,(src-1)*64+dest-1); end if;
     end loop;
   end loop;
 end loop;
 return case when cardinality(captures)>0 then captures else steps end;
end $$;

create function aura_private.four_won(b integer[],cell integer,side integer) returns boolean language plpgsql immutable set search_path='' as $$
declare rr int:=(cell-1)/7; cc int:=(cell-1)%7; dr int; dc int; direction int; n int; nr int; nc int; k int;
begin
 for dr,dc in select * from (values(0,1),(1,0),(1,1),(1,-1)) v(r,c) loop
   n:=1;
   foreach direction in array array[-1,1] loop
     for k in 1..3 loop
       nr:=rr+dr*k*direction; nc:=cc+dc*k*direction;
       if nr not between 0 and 5 or nc not between 0 and 6 or b[nr*7+nc+1]<>side then exit; end if;
       n:=n+1;
     end loop;
   end loop;
   if n>=4 then return true; end if;
 end loop;
 return false;
end $$;

create function aura_private.arcade_initial_state(typ text) returns jsonb language plpgsql volatile set search_path='' as $$
declare b integer[]; i int; rr int; cc int; q jsonb;
begin
 if typ='four' then return jsonb_build_object('board',to_jsonb(array_fill(0,array[42])));
 elsif typ='checkers' then
   b:=array_fill(0,array[64]);
   for i in 1..64 loop
     rr:=(i-1)/8; cc:=(i-1)%8;
     if (rr+cc)%2=1 then b[i]:=case when rr<3 then 2 when rr>4 then 1 else 0 end; end if;
   end loop;
   return jsonb_build_object('board',to_jsonb(b),'forced',null,'quiet',0);
 elsif typ='fleet' then
   return jsonb_build_object('fleet1',to_jsonb(aura_private.fleet_board()),'fleet2',to_jsonb(aura_private.fleet_board()),'shots1',to_jsonb(array_fill(0,array[36])),'shots2',to_jsonb(array_fill(0,array[36])));
 elsif typ='trivia' then
   select jsonb_agg(x) into q from (
     select x from jsonb_array_elements($questions$[
       {"question":"What planet is closest to the Sun?","options":["Venus","Mercury","Mars","Earth"],"answer":1},
       {"question":"How many sides does a hexagon have?","options":["5","7","8","6"],"answer":3},
       {"question":"What is the largest ocean?","options":["Atlantic","Pacific","Indian","Arctic"],"answer":1},
       {"question":"Which instrument has keys, pedals and strings?","options":["Flute","Trumpet","Piano","Drum"],"answer":2},
       {"question":"What gas do plants absorb for photosynthesis?","options":["Carbon dioxide","Oxygen","Helium","Nitrogen"],"answer":0},
       {"question":"How many minutes are in two and a half hours?","options":["120","130","150","180"],"answer":2},
       {"question":"What is the capital of Japan?","options":["Kyoto","Seoul","Osaka","Tokyo"],"answer":3},
       {"question":"Which animal is a mammal?","options":["Penguin","Dolphin","Turtle","Salmon"],"answer":1},
       {"question":"Which element has the symbol O?","options":["Oxygen","Gold","Iron","Neon"],"answer":0},
       {"question":"Which continent contains the Sahara?","options":["Asia","Australia","Africa","Europe"],"answer":2},
       {"question":"Which number is prime?","options":["9","15","21","17"],"answer":3},
       {"question":"What is the freezing point of water in Celsius?","options":["0","10","32","100"],"answer":0},
       {"question":"What is the largest planet in our solar system?","options":["Mars","Jupiter","Saturn","Neptune"],"answer":1},
       {"question":"Which country is home to the city of Rome?","options":["Spain","Greece","Italy","Portugal"],"answer":2},
       {"question":"How many strings are on a standard violin?","options":["6","5","3","4"],"answer":3},
       {"question":"Which bird is known for mimicking human speech?","options":["Parrot","Ostrich","Swan","Pigeon"],"answer":0},
       {"question":"What does a thermometer measure?","options":["Pressure","Temperature","Distance","Volume"],"answer":1},
       {"question":"Which is the smallest positive even number?","options":["4","1","2","0"],"answer":2},
       {"question":"Which gas makes up most of Earth's atmosphere?","options":["Oxygen","Argon","Carbon dioxide","Nitrogen"],"answer":3},
       {"question":"What is the name of the force that pulls objects toward Earth?","options":["Gravity","Magnetism","Friction","Buoyancy"],"answer":0},
       {"question":"How many degrees are in a right angle?","options":["45","90","180","360"],"answer":1},
       {"question":"Which metal is liquid near room temperature?","options":["Copper","Silver","Mercury","Aluminum"],"answer":2},
       {"question":"What is the largest land animal alive today?","options":["Giraffe","Rhino","Hippo","African elephant"],"answer":3},
       {"question":"Which shape has no corners?","options":["Circle","Triangle","Square","Rectangle"],"answer":0},
       {"question":"How many bones does a typical adult human skeleton have?","options":["106","206","306","406"],"answer":1},
       {"question":"Which language is primarily spoken in Brazil?","options":["Spanish","French","Portuguese","Italian"],"answer":2},
       {"question":"How many continents are there in the common seven-continent model?","options":["4","5","6","7"],"answer":3},
       {"question":"What is 12 times 12?","options":["144","124","132","148"],"answer":0},
       {"question":"Which animal is the fastest on land?","options":["Lion","Cheetah","Horse","Gazelle"],"answer":1},
       {"question":"Which planet is famous for its prominent rings?","options":["Venus","Earth","Saturn","Mars"],"answer":2}
     ]$questions$::jsonb) x order by random() limit 5
   ) selected;
   return jsonb_build_object('questions',q,'q',0,'score1',0,'score2',0);
 end if;
 raise exception 'unknown arcade game';
end $$;

-- Never return the opponent's fleet or the trivia answer key to the browser.
create function aura_private.arcade_view(typ text,s jsonb,side integer,finished boolean) returns jsonb language plpgsql stable set search_path='' as $$
declare q int; b int[];
begin
 if typ='four' then return jsonb_build_object('board',s->'board');
 elsif typ='checkers' then return jsonb_build_object('board',s->'board','forced',s->'forced','moves',to_jsonb(aura_private.checkers_moves(aura_private.arcade_array(s->'board'),side,(s->>'forced')::int)));
 elsif typ='fleet' then return jsonb_build_object('own',s->('fleet'||side),'incoming',s->('shots'||(3-side)),'shots',s->('shots'||side));
 elsif typ='trivia' then
   q:=(s->>'q')::int;
   return jsonb_build_object('round',least(q+1,5),'score1',s->'score1','score2',s->'score2','question',case when finished then null else (s->'questions'->q)-'answer' end);
 end if;
 return '{}'::jsonb;
end $$;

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

  if p_game_type is null or p_game_type not in ('rps','ttt','hangman','twenty','four','checkers','trivia','fleet') then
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

  v_game_name := case p_game_type when 'ttt' then 'Tic Tac Toe' when 'hangman' then 'Hangman' when 'twenty' then '20 Questions' when 'four' then 'Four in a Row' when 'checkers' then 'Checkers' when 'trivia' then 'Trivia Duel' when 'fleet' then 'Fleet Hunt' else 'Rock Paper Scissors' end;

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
        word_state=case when v_game.game_type in ('four','checkers','trivia','fleet') then aura_private.arcade_initial_state(v_game.game_type) else word_state end,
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
      'arcade_state',case when g.game_type in ('four','checkers','trivia','fleet') and g.status in ('active','finished') then aura_private.arcade_view(g.game_type,g.word_state,case when g.player1_id=v_uid then 1 else 2 end,g.status='finished') else null end,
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

  for v_game in select * from public.square_games where game_type in ('hangman','twenty','four','checkers','trivia','fleet') and status='active' and updated_at < now()-interval '7 days' order by id for update loop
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

create function public.play_arcade_game(p_game_id bigint,p_move integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare u uuid:=auth.uid(); g public.square_games; s jsonb; side int; other uuid; next_turn uuid; winner uuid; done bool:=false; b int[]; shots int[]; fleet int[]; row int; cell int; i int; src int; dest int; piece int; capture bool; promoted bool; forced int; quiet int; q int; score1 int; score2 int; nid bigint;
begin
 if u is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 if p_move is null then raise exception 'Choose a move'; end if;
 select * into g from public.square_games where id=p_game_id for update;
 if not found or g.status<>'active' or g.game_type not in ('four','checkers','trivia','fleet') or g.current_turn is distinct from u or u not in (g.player1_id,g.player2_id) then raise exception 'Not your turn'; end if;
 side:=case when g.player1_id=u then 1 else 2 end;
 other:=case when side=1 then g.player2_id else g.player1_id end;
 next_turn:=other; s:=g.word_state;
 if g.game_type='four' then
   if p_move not between 0 and 6 then raise exception 'Choose a column'; end if;
   b:=aura_private.arcade_array(s->'board'); cell:=null;
   for row in reverse 5..0 loop i:=row*7+p_move+1; if b[i]=0 then cell:=i; exit; end if; end loop;
   if cell is null then raise exception 'Column full'; end if;
   b[cell]:=side; s:=jsonb_build_object('board',to_jsonb(b));
   if aura_private.four_won(b,cell,side) then done:=true; winner:=u;
   elsif not 0=any(b) then done:=true; end if;
 elsif g.game_type='checkers' then
   b:=aura_private.arcade_array(s->'board'); forced:=(s->>'forced')::int;
   if p_move not between 0 and 4095 or not p_move=any(aura_private.checkers_moves(b,side,forced)) then raise exception 'Illegal checker move (captures are required)'; end if;
   src:=p_move/64+1; dest:=p_move%64+1; piece:=b[src]; capture:=abs((src-1)/8-(dest-1)/8)=2; promoted:=false;
   b[src]:=0; if capture then b[(src+dest)/2]:=0; end if;
   if piece=side and ((side=1 and (dest-1)/8=0) or (side=2 and (dest-1)/8=7)) then piece:=side+2; promoted:=true; end if;
   b[dest]:=piece; quiet:=case when capture or promoted then 0 else coalesce((s->>'quiet')::int,0)+1 end;
   forced:=null;
   if capture and not promoted and cardinality(aura_private.checkers_moves(b,side,dest))>0 then forced:=dest; next_turn:=u;
   elsif cardinality(aura_private.checkers_moves(b,3-side,null))=0 then done:=true; winner:=u;
   elsif quiet>=80 then done:=true; end if;
   s:=jsonb_build_object('board',to_jsonb(b),'forced',forced,'quiet',quiet);
 elsif g.game_type='trivia' then
   if p_move not between 0 and 3 then raise exception 'Choose an answer'; end if;
   q:=(s->>'q')::int; score1:=(s->>'score1')::int; score2:=(s->>'score2')::int;
   if q not between 0 and 4 then raise exception 'Trivia finished'; end if;
   if p_move=(s->'questions'->q->>'answer')::int then if side=1 then score1:=score1+1; else score2:=score2+1; end if; end if;
   if side=2 then q:=q+1; end if;
   if q=5 then done:=true; winner:=case when score1>score2 then g.player1_id when score2>score1 then g.player2_id else null end; end if;
   s:=s||jsonb_build_object('q',q,'score1',score1,'score2',score2);
 else
   if p_move not between 0 and 35 then raise exception 'Choose a target'; end if;
   shots:=aura_private.arcade_array(s->('shots'||side)); fleet:=aura_private.arcade_array(s->('fleet'||(3-side)));
   cell:=p_move+1; if shots[cell]<>0 then raise exception 'Already fired there'; end if;
   shots[cell]:=case when fleet[cell]>0 then 2 else 1 end;
   s:=jsonb_set(s,array['shots'||side],to_jsonb(shots));
   if (select count(*) from unnest(shots) x where x=2)=7 then done:=true; winner:=u; end if;
 end if;
 update public.square_games set word_state=s,current_turn=next_turn,updated_at=now() where id=g.id;
 if done then perform public.settle_square_game_internal(g.id,winner,case when winner is null then 'draw' else 'win' end);
 elsif next_turn<>u then insert into public.notifications(user_id,actor_id,type,game_id,message) values(next_turn,u,'game_turn',g.id,'Your Aura arcade game is ready for your next turn.') returning id into nid; end if;
 return jsonb_build_object('ok',true,'notification_id',nid);
end $$;

revoke all on function aura_private.arcade_array(jsonb),aura_private.fleet_board(),aura_private.checkers_moves(integer[],integer,integer),aura_private.four_won(integer[],integer,integer),aura_private.arcade_initial_state(text),aura_private.arcade_view(text,jsonb,integer,boolean) from public,anon,authenticated;
revoke all on function public.play_arcade_game(bigint,integer) from public,anon,authenticated;
grant execute on function public.play_arcade_game(bigint,integer) to authenticated;
commit;
