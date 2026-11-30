-- Stockwatch purchase orders. Run once in the Supabase SQL Editor, after staff-accounts.sql. Safe to run again.
-- Managers and owners create orders for suppliers, send them, and receive deliveries against them.
-- Orders include costs, so staff can't see them (staff keep receiving deliveries the usual way).

create table if not exists public.purchase_orders (
  id uuid primary key default gen_random_uuid(),
  number bigint generated always as identity,
  business_id uuid not null references public.businesses(id) on delete cascade,
  supplier_id uuid references public.suppliers(id) on delete set null,
  supplier_name text,
  status text not null default 'draft' check (status in ('draft', 'sent', 'partial', 'received', 'cancelled')),
  expected_on date,
  sent_at timestamptz,
  received_at timestamptz,
  notes text,
  created_by uuid default auth.uid(),
  created_at timestamptz not null default now()
);
create index if not exists purchase_orders_business on public.purchase_orders (business_id, created_at desc);

create table if not exists public.purchase_order_lines (
  id uuid primary key default gen_random_uuid(),
  po_id uuid not null references public.purchase_orders(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null,
  unit text,
  qty_ordered numeric not null check (qty_ordered > 0),
  unit_cost numeric not null default 0,
  qty_received numeric not null default 0,
  received_cost numeric,
  issue text check (issue is null or issue in ('short', 'damaged', 'substituted', 'not delivered', 'extra')),
  note text
);
create index if not exists purchase_order_lines_po on public.purchase_order_lines (po_id);

alter table public.purchase_orders enable row level security;
alter table public.purchase_order_lines enable row level security;
drop policy if exists "managers manage orders" on public.purchase_orders;
drop policy if exists "managers manage order lines" on public.purchase_order_lines;
create policy "managers manage orders" on public.purchase_orders for all to authenticated
  using (public.sw_can_manage(business_id)) with check (public.sw_can_manage(business_id));
create policy "managers manage order lines" on public.purchase_order_lines for all to authenticated
  using (public.sw_can_manage(business_id)) with check (public.sw_can_manage(business_id));
