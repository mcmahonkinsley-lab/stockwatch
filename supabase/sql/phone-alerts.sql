-- Stockwatch phone alerts (web push). Run once in the Supabase SQL Editor, after staff-accounts.sql.
-- One row per phone/browser that turned alerts on, for one location.
create table if not exists public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  business_id uuid not null references public.businesses(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  prefs jsonb not null default '{"expiry": true, "reorder": true, "price": false}'::jsonb,
  last_sent_on date,
  created_at timestamptz not null default now(),
  unique (business_id, endpoint)
);
create index if not exists push_subscriptions_business on public.push_subscriptions (business_id);
alter table public.push_subscriptions enable row level security;

-- Each person manages only their own phones, and only for locations they can open.
drop policy if exists "own phones" on public.push_subscriptions;
create policy "own phones" on public.push_subscriptions for all to authenticated
  using (user_id = auth.uid() and public.sw_can_access(business_id))
  with check (user_id = auth.uid() and public.sw_can_access(business_id));
