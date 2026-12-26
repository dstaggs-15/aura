-- pg_net was enabled for the Wisps scheduler. Prevent client roles from
-- reading queued job credentials or private HTTP responses.
revoke all on net.http_request_queue,net._http_response from public,anon,authenticated;
revoke execute on all functions in schema net from public,anon,authenticated;
-- Only metadata is streamed; the videos are still private signed URLs.
do $$ begin
  if exists(select 1 from pg_publication where pubname='supabase_realtime')
     and not exists(select 1 from pg_publication_tables where pubname='supabase_realtime' and schemaname='public' and tablename='wisps') then
    alter publication supabase_realtime add table public.wisps;
  end if;
end $$;
