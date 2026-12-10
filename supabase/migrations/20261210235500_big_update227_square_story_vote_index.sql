-- BIG UPDATE227: cover the Square story vote voter foreign key.
create index if not exists square_story_votes_voter_idx
  on public.square_story_votes(voter_id);
