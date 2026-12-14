create or replace function public.aura_missing_recent_votes() returns bigint[] language sql stable security invoker set search_path=public as $$
select coalesce(array_agg(p.id order by p.created_at desc,p.id desc) filter(where not exists(select 1 from public.votes v where v.post_id=p.id and v.voter_id=auth.uid() and v.value<>0)),array[]::bigint[])
from (select p.id,p.created_at from public.posts p where auth.uid() is not null and p.user_id<>auth.uid() and (p.visibility='public' or exists(select 1 from public.friendships f where f.status='accepted' and ((f.requester_id=auth.uid() and f.addressee_id=p.user_id) or (f.addressee_id=auth.uid() and f.requester_id=p.user_id)))) and not (p.callout_sentiment is not null and (exists(select 1 from public.post_callout_targets t where t.post_id=p.id and t.user_id=auth.uid()) or p.callout_target_id is not distinct from auth.uid())) order by p.created_at desc,p.id desc limit 3) p;
$$;
revoke all on function public.aura_missing_recent_votes() from public,anon;
grant execute on function public.aura_missing_recent_votes() to authenticated;
create or replace function public.enforce_recent_vote_participation() returns trigger language plpgsql security invoker set search_path=public as $$
declare missing bigint[];
begin
 if auth.uid() is not null then
 missing:=public.aura_missing_recent_votes();
 if cardinality(missing)>0 then raise exception 'Vote on % more recent post(s) before posting.',cardinality(missing); end if;
 end if;
 return new;
end;$$;
revoke all on function public.enforce_recent_vote_participation() from public,anon,authenticated;
create trigger enforce_recent_vote_participation before insert on public.posts for each row execute function public.enforce_recent_vote_participation();
create or replace function public.enforce_post_vote_lock() returns trigger language plpgsql security invoker set search_path=public as $$
begin
 if old.created_at <= (now() at time zone 'UTC') - interval '24 hours' and new.value is distinct from old.value then raise exception 'This vote is permanent after 24 hours.'; end if;
 if new.created_at is distinct from old.created_at then raise exception 'Vote creation time cannot change.'; end if;
 return new;
end;$$;
revoke all on function public.enforce_post_vote_lock() from public,anon,authenticated;
create trigger enforce_post_vote_lock before update on public.votes for each row execute function public.enforce_post_vote_lock();