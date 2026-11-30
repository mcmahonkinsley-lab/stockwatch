-- Stockwatch stock counts setup. Run all of this once in the Supabase SQL Editor.

-- Each product can belong to a storage area (Walk-in cooler, Dry storage, ...) so counts can be done one area at a time.
alter table public.products add column if not exists area text;

-- One row per finished count, with every counted line, for history and reporting.
create table if not exists public.stock_counts (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  area text,
  counted_by uuid default auth.uid(),
  items int not null default 0,
  short_value numeric not null default 0,
  over_value numeric not null default 0,
  lines jsonb not null default '[]'::jsonb,
  created_at timestamptz not null default now()
);
create index if not exists stock_counts_business_time on public.stock_counts (business_id, created_at desc);
alter table public.stock_counts enable row level security;
drop policy if exists "owner access" on public.stock_counts;
create policy "owner access" on public.stock_counts for all to authenticated
  using (exists (select 1 from public.businesses b where b.id = stock_counts.business_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from public.businesses b where b.id = stock_counts.business_id and b.owner_id = auth.uid()));
