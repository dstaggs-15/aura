-- BIG UPDATE227 follow-up security hardening.
-- Trigger functions should never be callable as RPCs.

revoke execute on function public.enforce_post_visibility_integrity() from public, anon, authenticated;
revoke execute on function public.enforce_private_post_tag_friend() from public, anon, authenticated;
revoke execute on function public.enforce_private_post_callout_friend() from public, anon, authenticated;
