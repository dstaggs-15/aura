-- BIG UPDATE228: prevent challenge spam from creating unnecessary Free-plan churn.

create or replace function public.enforce_square_game_creation_limit()
returns trigger
language plpgsql
security definer
set search_path = public
as $function$
begin
  if (
    select count(*)
    from public.square_games g
    where g.player1_id = new.player1_id
      and g.created_at > now() - interval '24 hours'
  ) >= 20 then
    raise exception 'daily game challenge limit reached';
  end if;
  return new;
end;
$function$;

revoke all on function public.enforce_square_game_creation_limit() from public, anon, authenticated;

drop trigger if exists square_game_creation_limit_trigger on public.square_games;
create trigger square_game_creation_limit_trigger
before insert on public.square_games
for each row execute function public.enforce_square_game_creation_limit();
