-- BIG UPDATE227: allow Aura Square story votes in the shared vote audit log.
alter table public.vote_events
  drop constraint if exists vote_events_source_type_check;

alter table public.vote_events
  add constraint vote_events_source_type_check
  check (source_type in ('post','profile','penalty','square_story'));
