-- Persist lifetime stats independently of the 30-day square_games cleanup.
-- Each record is a compact counter, not a duplicate game or wager history.
begin;

lock table public.square_games in share row exclusive mode;

create table public.square_game_records (
  player_id uuid not null references public.profiles(id) on delete cascade,
  game_type text not null check (game_type in ('rps','ttt','hangman','twenty')),
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  primary key (player_id, game_type)
);

-- The overall totals live separately so removing an opponent's profile cannot
-- erase a remaining player's lifetime trophies or record.
create table public.square_game_opponent_records (
  player_id uuid not null references public.profiles(id) on delete cascade,
  game_type text not null check (game_type in ('rps','ttt','hangman','twenty')),
  opponent_id uuid not null references public.profiles(id) on delete cascade,
  wins integer not null default 0 check (wins >= 0),
  losses integer not null default 0 check (losses >= 0),
  draws integer not null default 0 check (draws >= 0),
  check (player_id <> opponent_id),
  primary key (player_id, game_type, opponent_id)
);

create index square_game_opponent_records_opponent_idx
  on public.square_game_opponent_records (opponent_id);

alter table public.square_game_records enable row level security;
alter table public.square_game_opponent_records enable row level security;

revoke all on public.square_game_records, public.square_game_opponent_records
  from public, anon, authenticated;
grant select on public.square_game_records, public.square_game_opponent_records
  to authenticated;

create policy square_game_records_member_read
  on public.square_game_records for select to authenticated
  using ((select public.is_aura_member()));
create policy square_game_opponent_records_member_read
  on public.square_game_opponent_records for select to authenticated
  using ((select public.is_aura_member()));

-- Seed all completed results still present in the game table. The lock keeps
-- settlement and pruning from racing the backfill/trigger installation.
insert into public.square_game_records (player_id,game_type,wins,losses,draws)
select s.player_id, g.game_type,
       count(*) filter (where g.winner_id=s.player_id)::integer,
       count(*) filter (where g.winner_id=s.opponent_id)::integer,
       count(*) filter (where g.winner_id is null)::integer
from public.square_games g
cross join lateral (values (g.player1_id,g.player2_id), (g.player2_id,g.player1_id)) s(player_id,opponent_id)
where g.status='finished'
  and (g.winner_id in (g.player1_id,g.player2_id) or g.winner_id is null)
group by s.player_id,g.game_type;

insert into public.square_game_opponent_records (player_id,game_type,opponent_id,wins,losses,draws)
select s.player_id, g.game_type, s.opponent_id,
       count(*) filter (where g.winner_id=s.player_id)::integer,
       count(*) filter (where g.winner_id=s.opponent_id)::integer,
       count(*) filter (where g.winner_id is null)::integer
from public.square_games g
cross join lateral (values (g.player1_id,g.player2_id), (g.player2_id,g.player1_id)) s(player_id,opponent_id)
where g.status='finished'
  and (g.winner_id in (g.player1_id,g.player2_id) or g.winner_id is null)
group by s.player_id,g.game_type,s.opponent_id;

-- Runs in the same transaction as the existing server-side game settlement.
-- Direct clients cannot write square_games or the counter tables. This is
-- intentionally SECURITY INVOKER: the existing settlement RPC already runs
-- with the permissions needed to update the counters.
create function public.record_square_game_trophy_internal()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.status = 'finished' then return new; end if;
  end if;
  if new.status <> 'finished' then return new; end if;
  if new.winner_id is not null and new.winner_id not in (new.player1_id,new.player2_id) then
    raise exception 'invalid trophy winner';
  end if;

  insert into public.square_game_records as tally (player_id,game_type,wins,losses,draws)
  select s.player_id,new.game_type,
         case when new.winner_id=s.player_id then 1 else 0 end,
         case when new.winner_id=s.opponent_id then 1 else 0 end,
         case when new.winner_id is null then 1 else 0 end
  from (values (new.player1_id,new.player2_id), (new.player2_id,new.player1_id)) s(player_id,opponent_id)
  order by s.player_id
  on conflict (player_id,game_type) do update
    set wins=tally.wins+excluded.wins,
        losses=tally.losses+excluded.losses,
        draws=tally.draws+excluded.draws;

  insert into public.square_game_opponent_records as tally (player_id,game_type,opponent_id,wins,losses,draws)
  select s.player_id,new.game_type,s.opponent_id,
         case when new.winner_id=s.player_id then 1 else 0 end,
         case when new.winner_id=s.opponent_id then 1 else 0 end,
         case when new.winner_id is null then 1 else 0 end
  from (values (new.player1_id,new.player2_id), (new.player2_id,new.player1_id)) s(player_id,opponent_id)
  order by s.player_id
  on conflict (player_id,game_type,opponent_id) do update
    set wins=tally.wins+excluded.wins,
        losses=tally.losses+excluded.losses,
        draws=tally.draws+excluded.draws;

  return new;
end;
$$;

revoke all on function public.record_square_game_trophy_internal()
  from public, anon, authenticated;

create trigger record_square_game_trophy
  after insert or update of status on public.square_games
  for each row when (new.status='finished')
  execute function public.record_square_game_trophy_internal();

-- A single, read-only, RLS-respecting request. No secret moves, wagers, words,
-- questions, or individual match data are exposed.
create function public.get_square_trophy_case(p_player_id uuid)
returns jsonb
language plpgsql
stable
security invoker
set search_path = ''
as $$
declare v_records jsonb;
begin
  if auth.uid() is null or not public.is_aura_member() then
    raise exception 'not authorized' using errcode='42501';
  end if;

  select coalesce(jsonb_agg(jsonb_build_object(
    'game_type', r.game_type,
    'wins', r.wins,
    'losses', r.losses,
    'draws', r.draws,
    'opponents', coalesce((
      select jsonb_agg(jsonb_build_object(
        'opponent_id', o.opponent_id,
        'username', p.username,
        'wins', o.wins,
        'losses', o.losses,
        'draws', o.draws
      ) order by o.wins desc, o.losses desc, p.username, o.opponent_id)
      from public.square_game_opponent_records o
      join public.profiles p on p.id=o.opponent_id and p.is_member
      where o.player_id=r.player_id and o.game_type=r.game_type
    ),'[]'::jsonb)
  ) order by r.game_type),'[]'::jsonb)
  into v_records
  from public.square_game_records r
  where r.player_id=p_player_id;

  return v_records;
end;
$$;

revoke all on function public.get_square_trophy_case(uuid) from public, anon, authenticated;
grant execute on function public.get_square_trophy_case(uuid) to authenticated;

commit;
