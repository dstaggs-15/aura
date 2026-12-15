CREATE OR REPLACE FUNCTION public.aura_missing_recent_votes()
 RETURNS bigint[]
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
select coalesce(array_agg(p.id order by p.created_at desc,p.id desc) filter(where not exists(select 1 from public.votes v where v.post_id=p.id and v.voter_id=auth.uid() and v.value<>0)),array[]::bigint[])
from (
 select p.id,p.created_at from public.posts p
 join public.profiles owner on owner.id=p.user_id and owner.is_member
 where auth.uid() is not null and p.user_id<>auth.uid()
 and (p.visibility='public' or exists(select 1 from public.friendships f where f.status='accepted' and ((f.requester_id=auth.uid() and f.addressee_id=p.user_id) or (f.addressee_id=auth.uid() and f.requester_id=p.user_id))))
 and (p.callout_sentiment is null or (
   (p.callout_target_id is not null or exists(select 1 from public.post_callout_targets t where t.post_id=p.id and t.user_id<>p.user_id))
   and not exists(select 1 from public.post_callout_targets t where t.post_id=p.id and t.user_id=auth.uid())
   and (p.callout_target_id is distinct from auth.uid() or exists(select 1 from public.post_callout_targets t where t.post_id=p.id))
 ))
 order by p.created_at desc,p.id desc limit 2
) p;
$function$
;
