-- pg_net's managed owner may retain PUBLIC grants on its queue despite REVOKE
-- by the project role. Use action-bound one-time credentials so no reusable
-- secret is present in that queue.
create table aura_private.wisp_job_tokens (
  token_hash text primary key,
  purpose text not null check (purpose in ('cleanup','launch')),
  expires_at timestamptz not null
);
revoke all on aura_private.wisp_job_tokens from public,anon,authenticated;
create function aura_private.wisp_new_job_token(p_purpose text) returns text
language plpgsql security definer set search_path='' as $$
declare token text:=gen_random_uuid()::text||gen_random_uuid()::text;
begin
  delete from aura_private.wisp_job_tokens where expires_at<=now();
  insert into aura_private.wisp_job_tokens(token_hash,purpose,expires_at)
    values(encode(sha256(convert_to(token,'UTF8')),'hex'),p_purpose,now()+interval '2 minutes');
  return token;
end $$;
revoke all on function aura_private.wisp_new_job_token(text) from public,anon,authenticated;
create function public.wisp_verify_job(p_token text,p_purpose text) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  delete from aura_private.wisp_job_tokens
    where token_hash=encode(sha256(convert_to(p_token,'UTF8')),'hex') and purpose=p_purpose and expires_at>now();
  return found;
end $$;
revoke all on function public.wisp_verify_job(text,text) from public,anon,authenticated;
grant execute on function public.wisp_verify_job(text,text) to service_role;
revoke execute on function public.wisp_verify_job(text) from service_role;
create or replace function aura_private.dispatch_wisp_cleanup() returns bigint
language sql security definer set search_path='' as $$
  select net.http_post(
    url:='https://brncncciotzqtdooxlnl.supabase.co/functions/v1/wisps',
    headers:=jsonb_build_object('Content-Type','application/json','x-wisps-job-token',aura_private.wisp_new_job_token('cleanup')),
    body:='{"action":"cleanup"}'::jsonb,timeout_milliseconds:=55000
  )
$$;
-- Disable obsolete reusable verifier even for privileged callers.
create or replace function public.wisp_verify_job(p_token text) returns boolean
language sql stable security definer set search_path='' as $$ select false $$;
