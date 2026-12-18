begin;
create table public.square_pets (
 user_id uuid primary key references public.profiles(id) on delete cascade,
 pet_type text not null check(pet_type in ('dog','cat','fox','rabbit','frog','duck')),
 name text not null check(char_length(trim(name)) between 1 and 24),
 updated_at timestamptz not null default now()
);
alter table public.square_pets enable row level security;
revoke all on public.square_pets from public,anon,authenticated;
grant select,insert,update,delete on public.square_pets to authenticated;
create policy square_pets_read on public.square_pets for select to authenticated using ((select public.is_aura_member()));
create policy square_pets_adopt on public.square_pets for insert to authenticated with check ((select public.is_aura_member()) and user_id=(select auth.uid()) and exists(select 1 from public.aura_citizens c where c.user_id=auth.uid()));
create policy square_pets_edit on public.square_pets for update to authenticated using ((select public.is_aura_member()) and user_id=(select auth.uid())) with check ((select public.is_aura_member()) and user_id=(select auth.uid()));
create policy square_pets_hide on public.square_pets for delete to authenticated using ((select public.is_aura_member()) and user_id=(select auth.uid()));

create schema if not exists aura_private;
revoke all on schema aura_private from public,anon,authenticated;
create table aura_private.square_hunt_claims (
 week date not null,
 player_id uuid not null references public.profiles(id) on delete cascade,
 token smallint not null check(token between 1 and 3),
 collected_at timestamptz not null default now(),
 primary key(week,player_id,token)
);
create index square_hunt_claims_player_idx on aura_private.square_hunt_claims(player_id,week);
alter table aura_private.square_hunt_claims enable row level security;
revoke all on aura_private.square_hunt_claims from public,anon,authenticated;

create function aura_private.square_hunt_week() returns date language sql stable set search_path='' as $$
 select date_trunc('week',now() at time zone 'America/Chicago')::date
$$;
create function public.get_square_hunt() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare w date:=aura_private.square_hunt_week(); uid uuid:=auth.uid(); result jsonb;
begin
 if uid is null or not public.is_aura_member() then raise exception 'not authorized'; end if;
 select jsonb_build_object('week',w,
 'mine',coalesce((select jsonb_agg(token order by token) from aura_private.square_hunt_claims where week=w and player_id=uid),'[]'::jsonb),
 'total',(select count(*) from aura_private.square_hunt_claims h join public.profiles p on p.id=h.player_id and p.is_member where h.week=w),
 'goal',greatest(3,(select count(*)*3 from public.aura_citizens c join public.profiles p on p.id=c.user_id and p.is_member)),
 'members',coalesce((select jsonb_agg(to_jsonb(t) order by t.tokens desc,t.name) from (select p.username as name,count(*) as tokens from aura_private.square_hunt_claims h join public.profiles p on p.id=h.player_id and p.is_member where h.week=w group by p.id,p.username) t),'[]'::jsonb)
 ) into result;
 return result;
end $$;
create function public.collect_square_hunt_token(p_week date,p_token integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare uid uuid:=auth.uid();
begin
 if uid is null or not public.is_aura_member() or not exists(select 1 from public.aura_citizens c where c.user_id=uid) then raise exception 'Create a citizen first'; end if;
 if p_week is distinct from aura_private.square_hunt_week() or p_token is null or p_token not between 1 and 3 then raise exception 'This hunt has changed. Refresh the Square.'; end if;
 insert into aura_private.square_hunt_claims(week,player_id,token) values(p_week,uid,p_token) on conflict do nothing;
 return public.get_square_hunt();
end $$;
revoke all on function aura_private.square_hunt_week(),public.get_square_hunt(),public.collect_square_hunt_token(date,integer) from public,anon,authenticated;
grant execute on function public.get_square_hunt(),public.collect_square_hunt_token(date,integer) to authenticated;
commit;
