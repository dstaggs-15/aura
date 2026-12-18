begin;
lock table public.square_pets in access exclusive mode;
create table aura_private.square_pet_collection (
 id uuid primary key default gen_random_uuid(),
 user_id uuid not null references public.profiles(id) on delete cascade,
 pet_type text not null check(pet_type in ('dog','cat','fox','rabbit','frog','duck')),
 name text not null check(char_length(trim(name)) between 1 and 24),
 is_visible boolean not null default true,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now()
);
create index square_pet_collection_owner_idx on aura_private.square_pet_collection(user_id);
alter table aura_private.square_pet_collection enable row level security;
revoke all on aura_private.square_pet_collection from public,anon,authenticated;
insert into aura_private.square_pet_collection(user_id,pet_type,name,created_at,updated_at)
select user_id,pet_type,name,updated_at,updated_at from public.square_pets;
revoke insert,update,delete,truncate,references,trigger on public.square_pets from public,anon,authenticated;
create table aura_private.square_pet_votes(
 pet_id uuid not null references aura_private.square_pet_collection(id) on delete cascade,
 voter_id uuid not null references public.profiles(id) on delete cascade,
 value smallint not null check(value in(-1,1)),
 primary key(pet_id,voter_id)
);
create index square_pet_votes_voter_idx on aura_private.square_pet_votes(voter_id);
alter table aura_private.square_pet_votes enable row level security;
revoke all on aura_private.square_pet_votes from public,anon,authenticated;
create function public.list_square_pets() returns jsonb language plpgsql stable security definer set search_path='' as $$
declare v_uid uuid:=auth.uid();
begin
 if v_uid is null or not public.is_aura_member() then raise exception 'Not authorized'; end if;
 return (select coalesce(jsonb_agg(to_jsonb(p)||jsonb_build_object('score',v.score,'upvotes',v.upvotes,'downvotes',v.downvotes,'my_vote',v.my_vote) order by p.created_at,p.id),'[]'::jsonb)
 from aura_private.square_pet_collection p join public.profiles owner on owner.id=p.user_id and owner.is_member
 cross join lateral (select coalesce(sum(x.value),0) score,count(*) filter(where x.value=1) upvotes,count(*) filter(where x.value=-1) downvotes,coalesce(max(x.value) filter(where x.voter_id=v_uid),0) my_vote from aura_private.square_pet_votes x where x.pet_id=p.id) v
 where p.is_visible or p.user_id=v_uid);
end;$$;
create function public.adopt_square_pet(p_pet_id uuid,p_pet_type text,p_name text,p_expected_price integer) returns jsonb language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_balance numeric; v_owner uuid; v_count integer; v_price numeric;
begin
 if v_uid is null or not public.is_aura_member() then raise exception 'Not authorized'; end if;
 if p_pet_id is null or p_pet_type is null or p_pet_type not in ('dog','cat','fox','rabbit','frog','duck') or p_name is null or char_length(trim(p_name)) not between 1 and 24 then raise exception 'Choose a valid pet and name of 1–24 characters'; end if;
 select aura into v_balance from public.profiles where id=v_uid and is_member for update;
 if not found then raise exception 'Not authorized'; end if;
 if not exists(select 1 from public.aura_citizens where user_id=v_uid) then raise exception 'Customize a citizen before adopting a pet'; end if;
 select user_id into v_owner from aura_private.square_pet_collection where id=p_pet_id;
 if found then
   if v_owner<>v_uid then raise exception 'Invalid pet ID'; end if;
   return jsonb_build_object('id',p_pet_id,'price',0,'balance_after',v_balance,'already_adopted',true);
 end if;
 select count(*) into v_count from aura_private.square_pet_collection where user_id=v_uid;
 if v_count>=5 then raise exception 'You can own up to five pets'; end if;
 v_price:=case when v_count>0 then 25 else 0 end;
 if p_expected_price is distinct from v_price then raise exception 'Your collection changed. Review the current fee and try again'; end if;
 if v_price>0 then
   if coalesce(v_balance,0)<v_price then raise exception 'Not enough Aura for the 25 Aura pet fee'; end if;
   v_balance:=public.apply_aura_delta_internal(v_uid,-v_price,'pet_fee','Adopted an additional Aura pet');
   update public.tax_bucket set amount=round((coalesce(amount,0)+v_price)::numeric,1) where id=1;
   if not found then raise exception 'Prize pool unavailable'; end if;
 end if;
 insert into aura_private.square_pet_collection(id,user_id,pet_type,name) values(p_pet_id,v_uid,p_pet_type,trim(p_name));
 return jsonb_build_object('id',p_pet_id,'price',v_price,'balance_after',v_balance);
end;$$;
create function public.update_square_pet(p_pet_id uuid,p_name text,p_visible boolean) returns void language plpgsql security definer set search_path='' as $$
begin
 if auth.uid() is null or not public.is_aura_member() then raise exception 'Not authorized'; end if;
 if p_name is null or char_length(trim(p_name)) not between 1 and 24 or p_visible is null then raise exception 'Choose a valid pet name'; end if;
 update aura_private.square_pet_collection set name=trim(p_name),is_visible=p_visible,updated_at=now() where id=p_pet_id and user_id=auth.uid();
 if not found then raise exception 'Pet not found'; end if;
end;$$;
create function public.vote_square_pet(p_pet_id uuid,p_value integer) returns void language plpgsql security definer set search_path='' as $$
declare v_uid uuid:=auth.uid(); v_owner uuid;
begin
 if v_uid is null or not public.is_aura_member() then raise exception 'Not authorized'; end if;
 if p_value is null or p_value not in(-1,0,1) then raise exception 'Invalid vote'; end if;
 select p.user_id into v_owner from aura_private.square_pet_collection p join public.profiles owner on owner.id=p.user_id and owner.is_member where p.id=p_pet_id and p.is_visible for update of p;
 if not found then raise exception 'This pet is not available for voting'; end if;
 if v_owner=v_uid then raise exception 'You cannot vote on your own pet'; end if;
 if p_value=0 then delete from aura_private.square_pet_votes where pet_id=p_pet_id and voter_id=v_uid;
 else insert into aura_private.square_pet_votes(pet_id,voter_id,value) values(p_pet_id,v_uid,p_value) on conflict(pet_id,voter_id) do update set value=excluded.value;
 end if;
end;$$;
revoke all on function public.list_square_pets(),public.adopt_square_pet(uuid,text,text,integer),public.update_square_pet(uuid,text,boolean),public.vote_square_pet(uuid,integer) from public,anon,authenticated;
grant execute on function public.list_square_pets(),public.adopt_square_pet(uuid,text,text,integer),public.update_square_pet(uuid,text,boolean),public.vote_square_pet(uuid,integer) to authenticated;
commit;