alter function public.vote_cost(integer) set search_path=public;
revoke execute on function public.edit_my_post(bigint,text),public.manage_friend_request(uuid,text) from public,anon;
grant execute on function public.edit_my_post(bigint,text),public.manage_friend_request(uuid,text) to authenticated;
revoke execute on function public.notify_comment_mentions(),public.validate_comment_reply(),public.validate_post_callout() from public,anon,authenticated;
create or replace function public.apply_inactivity_penalties_daily() returns void language plpgsql security definer set search_path=public as $$
declare r record; v_total integer; v_already integer; v_days integer; v_today date := timezone('America/Chicago',now())::date;
begin
for r in select id,last_checkin,last_penalty_date from public.profiles where is_member and last_checkin is not null order by id for update loop
v_total:=least(20,greatest(0,v_today-r.last_checkin-1));
v_already:=least(20,greatest(0,coalesce(r.last_penalty_date,r.last_checkin)-r.last_checkin));
v_days:=greatest(0,v_total-v_already);
if v_days>0 then
perform public.apply_aura_delta_internal(r.id,-2*v_days,'inactivity',v_days::text||' missed daily check-in'||case when v_days=1 then '' else 's' end);
update public.profiles set streak=0,last_penalty_date=v_today-1 where id=r.id;
end if;
end loop;
end $$;
revoke execute on function public.apply_inactivity_penalties_daily() from public,anon,authenticated;
