-- Stockwatch staff accounts. Run all of this once in the Supabase SQL Editor.
-- Safe to run again. Owners keep full access to everything they have today.
--
-- Roles per location (business):
--   owner   - the account that created it: everything, including team, locations, settings
--   manager - stock, receiving, counts, sales, waste, suppliers
--   staff   - stock, receiving, counts, sales, waste (no suppliers, team or settings)
-- IMPORTANT: keep "Confirm email" ON in Authentication, so an invite can only be claimed by
-- someone who really owns the invited email address.

-- 1. Team table: one row per invited person per location
create table if not exists public.memberships (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  email text not null,
  user_id uuid references auth.users(id) on delete cascade,
  role text not null default 'staff' check (role in ('staff', 'manager')),
  invited_by uuid default auth.uid(),
  created_at timestamptz not null default now(),
  accepted_at timestamptz,
  unique (business_id, email)
);
create index if not exists memberships_user on public.memberships (user_id);
alter table public.memberships enable row level security;

-- 2. Role helpers. SECURITY DEFINER so the rules below can check roles without looping.
create or replace function public.sw_role(b uuid) returns text
language sql stable security definer set search_path = public as $$
  select case
    when exists (select 1 from public.businesses where id = b and owner_id = auth.uid()) then 'owner'
    else (select role from public.memberships where business_id = b and user_id = auth.uid() limit 1)
  end
$$;
create or replace function public.sw_can_access(b uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.sw_role(b) is not null $$;
create or replace function public.sw_can_manage(b uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.sw_role(b) in ('owner', 'manager') $$;
create or replace function public.sw_is_owner(b uuid) returns boolean
language sql stable security definer set search_path = public as $$ select public.sw_role(b) = 'owner' $$;

-- 3. Claim invites at sign-in: links waiting invites for this user's CONFIRMED email.
create or replace function public.accept_invites() returns integer
language plpgsql security definer set search_path = public, auth as $$
declare em text; confirmed timestamptz; n integer;
begin
  select email, email_confirmed_at into em, confirmed from auth.users where id = auth.uid();
  if em is null or confirmed is null then return 0; end if;
  update public.memberships set user_id = auth.uid(), accepted_at = now()
   where lower(email) = lower(em) and user_id is null;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.accept_invites() from public, anon;
grant execute on function public.accept_invites() to authenticated;

-- 4. Who did what: every new history row records the signed-in person.
alter table public.movements add column if not exists created_by uuid default auth.uid();

-- 5. Security rules
-- Team: owners manage their team; people can see their own memberships.
drop policy if exists "owner manages team" on public.memberships;
drop policy if exists "members see own membership" on public.memberships;
create policy "owner manages team" on public.memberships for all to authenticated
  using (public.sw_is_owner(business_id)) with check (public.sw_is_owner(business_id));
create policy "members see own membership" on public.memberships for select to authenticated
  using (user_id = auth.uid());

-- Locations: members can see them; only the owner creates, renames or deletes.
drop policy if exists "own business" on public.businesses;
drop policy if exists "Owners manage their businesses" on public.businesses;
drop policy if exists "members read business" on public.businesses;
drop policy if exists "owner creates business" on public.businesses;
drop policy if exists "owner updates business" on public.businesses;
drop policy if exists "owner deletes business" on public.businesses;
create policy "members read business" on public.businesses for select to authenticated
  using (owner_id = auth.uid() or public.sw_can_access(id));
create policy "owner creates business" on public.businesses for insert to authenticated
  with check (owner_id = auth.uid());
create policy "owner updates business" on public.businesses for update to authenticated
  using (owner_id = auth.uid()) with check (owner_id = auth.uid());
create policy "owner deletes business" on public.businesses for delete to authenticated
  using (owner_id = auth.uid());

-- Day-to-day tables: everyone on the team can read and record.
do $$
declare t text;
begin
  foreach t in array array['products', 'batches', 'movements', 'menu_items', 'menu_ingredients', 'stock_counts', 'decisions'] loop
    if to_regclass('public.' || t) is null then continue; end if;
    execute format('drop policy if exists "owner access" on public.%I', t);
    execute format('drop policy if exists "Users manage own menu items" on public.%I', t);
    execute format('drop policy if exists "team access" on public.%I', t);
    execute format('create policy "team access" on public.%I for all to authenticated
      using (public.sw_can_access(business_id)) with check (public.sw_can_access(business_id))', t);
  end loop;
end $$;

-- Suppliers: everyone can see them (needed for receiving); managers and owners change them.
drop policy if exists "owner access" on public.suppliers;
drop policy if exists "team reads suppliers" on public.suppliers;
drop policy if exists "managers add suppliers" on public.suppliers;
drop policy if exists "managers edit suppliers" on public.suppliers;
drop policy if exists "managers delete suppliers" on public.suppliers;
create policy "team reads suppliers" on public.suppliers for select to authenticated
  using (public.sw_can_access(business_id));
create policy "managers add suppliers" on public.suppliers for insert to authenticated
  with check (public.sw_can_manage(business_id));
create policy "managers edit suppliers" on public.suppliers for update to authenticated
  using (public.sw_can_manage(business_id)) with check (public.sw_can_manage(business_id));
create policy "managers delete suppliers" on public.suppliers for delete to authenticated
  using (public.sw_can_manage(business_id));

-- Morning email settings: owner only.
do $$
begin
  if to_regclass('public.alert_settings') is not null then
    execute 'drop policy if exists "owner access" on public.alert_settings';
    execute 'drop policy if exists "owner only" on public.alert_settings';
    execute 'create policy "owner only" on public.alert_settings for all to authenticated
      using (public.sw_is_owner(business_id)) with check (public.sw_is_owner(business_id))';
  end if;
end $$;
