-- Fix Aura citizen drawing saves after the smoother drawing editor increased point density.
-- The client caps drawings at 80 strokes / 3,600 points; 60 KB was too small for valid drawings.

alter table public.aura_citizens
  drop constraint if exists aura_citizens_drawing_array;

alter table public.aura_citizens
  add constraint aura_citizens_drawing_array
  check (
    jsonb_typeof(drawing) = 'array'
    and octet_length(drawing::text) <= 250000
  );
