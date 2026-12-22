-- A fleet has three straight ships covering 3, 2 and 2 distinct cells.
-- Each of the three base-72 digits encodes a starting cell and orientation.
create or replace function aura_private.fleet_board_from_code(p_move integer)
returns integer[] language plpgsql immutable set search_path=''
as $$
declare
  b integer[]:=array_fill(0,array[36]);
  remaining integer;
  digit integer;
  ship integer;
  ship_length integer;
  start_cell integer;
  vertical boolean;
  step integer;
  i integer;
  pos integer;
begin
  if p_move is null or p_move not between 1000000 and 1373247 then
    raise exception 'Place all three ships before firing';
  end if;
  remaining:=p_move-1000000;
  for ship in 1..3 loop
    digit:=remaining%72;
    remaining:=remaining/72;
    start_cell:=digit/2;
    vertical:=digit%2=1;
    ship_length:=case when ship=1 then 3 else 2 end;
    if (vertical and start_cell/6+ship_length>6) or (not vertical and start_cell%6+ship_length>6) then
      raise exception 'Ships must fit entirely on the board';
    end if;
    step:=case when vertical then 6 else 1 end;
    for i in 0..ship_length-1 loop
      pos:=start_cell+i*step+1;
      if b[pos]<>0 then raise exception 'Ships cannot overlap'; end if;
      b[pos]:=ship;
    end loop;
  end loop;
  return b;
end;
$$;
revoke all on function aura_private.fleet_board_from_code(integer) from public,anon,authenticated;

CREATE OR REPLACE FUNCTION aura_private.arcade_initial_state(typ text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO ''
AS $function$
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
   return jsonb_build_object('manual',true,'ready1',false,'ready2',false,'fleet1',to_jsonb(array_fill(0,array[36])),'fleet2',to_jsonb(array_fill(0,array[36])),'shots1',to_jsonb(array_fill(0,array[36])),'shots2',to_jsonb(array_fill(0,array[36])));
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
end $function$;

CREATE OR REPLACE FUNCTION aura_private.arcade_view(typ text, s jsonb, side integer, finished boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE
 SET search_path TO ''
AS $function$
declare q int; b int[];
begin
 if typ='four' then return jsonb_build_object('board',s->'board');
 elsif typ='checkers' then return jsonb_build_object('board',s->'board','forced',s->'forced','moves',to_jsonb(aura_private.checkers_moves(aura_private.arcade_array(s->'board'),side,(s->>'forced')::int)));
 elsif typ='fleet' then return jsonb_build_object(
   'own',s->('fleet'||side),'incoming',s->('shots'||(3-side)),'shots',s->('shots'||side),
   'manualPlacement',coalesce((s->>'manual')::boolean,false),
   'yourReady',coalesce((s->>('ready'||side))::boolean,true),
   'opponentReady',coalesce((s->>('ready'||(3-side)))::boolean,true));
 elsif typ='trivia' then
   q:=(s->>'q')::int;
   return jsonb_build_object('round',least(q+1,5),'score1',s->'score1','score2',s->'score2','question',case when finished then null else (s->'questions'->q)-'answer' end);
 end if;
 return '{}'::jsonb;
end $function$;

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
      'your_turn',g.status='active' and case
        when g.game_type='fleet' and coalesce((g.word_state->>'manual')::boolean,false)
          and not (coalesce((g.word_state->>'ready1')::boolean,false) and coalesce((g.word_state->>'ready2')::boolean,false))
        then not coalesce((g.word_state->>(case when g.player1_id=v_uid then 'ready1' else 'ready2' end))::boolean,false)
        else g.current_turn=v_uid end,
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
$function$;

CREATE OR REPLACE FUNCTION public.play_arcade_game(p_game_id bigint, p_move integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO ''
AS $function$
declare u uuid:=auth.uid(); g public.square_games; s jsonb; side int; other uuid; next_turn uuid; winner uuid; done bool:=false; b int[]; shots int[]; fleet int[]; row int; cell int; i int; src int; dest int; piece int; capture bool; promoted bool; forced int; quiet int; q int; score1 int; score2 int; nid bigint;
begin
 if u is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 if p_move is null then raise exception 'Choose a move'; end if;
 select * into g from public.square_games where id=p_game_id for update;
 if not found or g.status<>'active' or g.game_type not in ('four','checkers','trivia','fleet') or u not in (g.player1_id,g.player2_id) then raise exception 'Not your turn'; end if;
 side:=case when g.player1_id=u then 1 else 2 end;
 other:=case when side=1 then g.player2_id else g.player1_id end;
 next_turn:=other; s:=g.word_state;
 -- Both players may deploy simultaneously. The row lock makes both submissions atomic.
 if g.game_type='fleet' and coalesce((s->>'manual')::boolean,false)
   and not (coalesce((s->>'ready1')::boolean,false) and coalesce((s->>'ready2')::boolean,false)) then
   if coalesce((s->>('ready'||side))::boolean,false) then raise exception 'Your fleet is already locked'; end if;
   fleet:=aura_private.fleet_board_from_code(p_move);
   s:=jsonb_set(s,array['fleet'||side],to_jsonb(fleet));
   s:=jsonb_set(s,array['ready'||side],'true'::jsonb);
   if coalesce((s->>'ready1')::boolean,false) and coalesce((s->>'ready2')::boolean,false) then
     next_turn:=g.player1_id;
   else
     next_turn:=other;
   end if;
   update public.square_games set word_state=s,current_turn=next_turn,updated_at=now() where id=g.id;
   if next_turn<>u then
     insert into public.notifications(user_id,actor_id,type,game_id,message)
       values(next_turn,u,'game_turn',g.id,case when coalesce((s->>'ready1')::boolean,false) and coalesce((s->>'ready2')::boolean,false)
         then 'Both Fleet Hunt players have deployed. Fire your first shot!' else 'Your Fleet Hunt opponent deployed. Place your fleet!' end)
       returning id into nid;
   end if;
   return jsonb_build_object('ok',true,'notification_id',nid);
 end if;
 if g.current_turn is distinct from u then raise exception 'Not your turn'; end if;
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
end $function$;
