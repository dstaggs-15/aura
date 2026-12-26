-- Run in a transaction against a project containing at least one Aura member.
-- All generated records are rolled back; no actual member Wisp data is changed.
begin;
do $$
declare u uuid; a uuid:=gen_random_uuid(); b uuid:=gen_random_uuid(); c uuid:=gen_random_uuid(); d uuid:=gen_random_uuid(); r public.wisps; blocked boolean;
begin
 select id into u from public.profiles where is_member and not exists(select 1 from public.wisps where user_id=profiles.id) limit 1;
 if u is null then raise exception 'Choose a test project with an unused member'; end if;
 r:=public.wisp_reserve(u,a,5900,10000,'video/mp4');
 r:=public.wisp_finalize(u,a);
 if r.state <> 'ready' or r.expires_at-r.created_at<>interval '24 hours' then raise exception 'FAIL expiry'; end if;
 blocked:=false;
 begin perform public.wisp_reserve(u,b,5000,10000,'video/mp4'); exception when others then if sqlerrm like '%already have an active Wisp%' then blocked:=true; else raise; end if; end;
 if not blocked then raise exception 'FAIL one active'; end if;
 r:=public.wisp_change(u,a,'star');
 r:=public.wisp_reserve(u,b,5000,10000,'video/mp4'); r:=public.wisp_finalize(u,b); r:=public.wisp_change(u,b,'star');
 r:=public.wisp_reserve(u,c,5000,10000,'video/mp4'); r:=public.wisp_finalize(u,c);
 blocked:=false;
 begin perform public.wisp_change(u,c,'star'); exception when others then if sqlerrm like '%only two starred%' then blocked:=true; else raise; end if; end;
 if not blocked then raise exception 'FAIL two stars'; end if;
 blocked:=false;
 begin perform public.wisp_change(u,a,'unstar'); exception when others then if sqlerrm like '%Delete your current%' then blocked:=true; else raise; end if; end;
 if not blocked then raise exception 'FAIL unstar collision'; end if;
 update public.wisps set expires_at=now()-interval '1 minute' where id in(a,c);
 if not exists(select 1 from public.wisp_cleanup_batch() x where x.id=c) then raise exception 'FAIL expired cleanup'; end if;
 if (select state from public.wisps where id=a)<>'ready' then raise exception 'FAIL starred cleanup safety'; end if;
 r:=public.wisp_reserve(u,d,5000,10000,'video/mp4'); r:=public.wisp_change(u,d,'delete');
 if r.state<>'deleting' then raise exception 'FAIL delete release'; end if;
 blocked:=false;
 begin perform public.wisp_reserve(u,gen_random_uuid(),6001,10000,'video/mp4'); exception when check_violation then blocked:=true; end;
 if not blocked then raise exception 'FAIL six second constraint'; end if;
end $$;
rollback;
