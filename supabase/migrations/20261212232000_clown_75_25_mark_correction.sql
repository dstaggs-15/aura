-- Clown mode 75/25 economy rule + one-time Mark correction.
-- From 2026-12-12 forward, any vote-based Aura gain while below 0 uses a flat
-- 25% clown tax (75% kept / 25% weekly pool), replacing the old 25/35/50 tiers.
--
-- Mark retro correction, requested for 2026-11-15 through 2026-12-12 23:15 UTC:
-- - 28.4 Aura restores the amount over-withheld by the old clown tax tiers.
-- - The same 28.4 Aura is removed from the weekly pool.
-- - 150 Aura reverses one "No Aura post for 10.5 days" penalty from 2026-11-05.
-- Both ledger entries intentionally use the requested audit description.

create or replace function public.clown_tax_rate(p_balance numeric)
returns numeric
language sql
immutable
set search_path = public
as $function$
  select case
    when p_balance < 0 then 0.25
    else 0
  end::numeric;
$function$;

do $block$
declare
  v_mark uuid;
  v_tax_correction numeric := 28.4;
  v_penalty_refund numeric := 150;
begin
  select id into v_mark
  from public.profiles
  where lower(username) = 'mark_angel'
  limit 1;

  if v_mark is null then
    raise exception 'Mark profile not found';
  end if;

  if not exists (
    select 1
    from public.aura_ledger
    where user_id = v_mark
      and type = 'admin_correction'
      and amount = v_tax_correction
      and description = 'bug was found in code glitch correction'
  ) then
    perform public.apply_aura_delta_internal(
      v_mark,
      v_tax_correction,
      'admin_correction',
      'bug was found in code glitch correction'
    );

    update public.tax_bucket
    set amount = greatest(0, round((coalesce(amount,0) - v_tax_correction)::numeric,1))
    where id = 1;
  end if;

  if not exists (
    select 1
    from public.aura_ledger
    where user_id = v_mark
      and type = 'admin_correction'
      and amount = v_penalty_refund
      and description = 'bug was found in code glitch correction'
  ) then
    perform public.apply_aura_delta_internal(
      v_mark,
      v_penalty_refund,
      'admin_correction',
      'bug was found in code glitch correction'
    );
  end if;
end;
$block$;
