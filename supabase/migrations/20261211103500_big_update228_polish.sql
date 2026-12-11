-- BIG UPDATE228 polish: update-read receipts + retire/refund Beanie.

create table if not exists public.app_update_reads (
  user_id uuid not null references public.profiles(id) on delete cascade,
  update_key text not null check (char_length(update_key) between 1 and 80),
  read_at timestamptz not null default now(),
  primary key (user_id, update_key)
);

alter table public.app_update_reads enable row level security;

grant select, insert on public.app_update_reads to authenticated;
revoke update, delete on public.app_update_reads from anon, authenticated;

drop policy if exists app_update_reads_own_select on public.app_update_reads;
create policy app_update_reads_own_select
on public.app_update_reads
for select
to authenticated
using ((select auth.uid()) = user_id and public.is_aura_member());

drop policy if exists app_update_reads_own_insert on public.app_update_reads;
create policy app_update_reads_own_insert
on public.app_update_reads
for insert
to authenticated
with check ((select auth.uid()) = user_id and public.is_aura_member());

-- The Beanie is retired because it clashes visually with existing Aura rank/head icons.
-- Refund every purchase exactly once and reverse the Shop contribution from the weekly pool.
do $block$
declare
  v_owner uuid;
  v_price numeric := 25;
begin
  for v_owner in
    select user_id
    from public.aura_shop_inventory
    where item_key = 'hat_beanie'
    for update
  loop
    perform public.apply_aura_delta_internal(
      v_owner,
      v_price,
      'admin_correction',
      'Refunded retired Aura Shop Beanie'
    );

    update public.tax_bucket
    set amount = greatest(0, round((coalesce(amount,0) - v_price)::numeric,1))
    where id = 1;

    update public.aura_citizens
    set cosmetics = case
      when cosmetics->>'hat' = 'hat_beanie' then jsonb_set(coalesce(cosmetics,'{}'::jsonb), '{hat}', 'null'::jsonb, true)
      else cosmetics
    end,
    updated_at = now()
    where user_id = v_owner;

    delete from public.aura_shop_inventory
    where user_id = v_owner
      and item_key = 'hat_beanie';
  end loop;
end;
$block$;

comment on table public.app_update_reads is
  'Tracks which in-app update notices each Aura member has opened. One tiny row per member per update.';
