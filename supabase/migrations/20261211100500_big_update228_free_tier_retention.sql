-- BIG UPDATE228 free-tier retention and supporting indexes.

create index if not exists friend_streaks_friend_high_idx
  on public.friend_streaks(friend_high);

create index if not exists square_games_current_turn_idx
  on public.square_games(current_turn)
  where current_turn is not null;

create index if not exists square_games_winner_idx
  on public.square_games(winner_id)
  where winner_id is not null;

create or replace function public.expire_square_games()
returns integer
language plpgsql
security definer
set search_path = public
as $function$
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

  -- Game history is only useful in the UI for a short period. Prune old resolved
  -- rows automatically so this feature stays negligible on the Free plan.
  delete from public.square_games
  where status in ('finished','cancelled')
    and coalesce(resolved_at,updated_at) < now() - interval '30 days';

  return v_count;
end;
$function$;

revoke all on function public.expire_square_games() from public, anon, authenticated;
