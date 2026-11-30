-- Stockwatch morning email setup.
-- Run PART 1 first. Then follow the steps in PART 2 (it has two queries to run separately).

-- ============ PART 1: settings table ============
create table if not exists public.alert_settings (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  email_enabled boolean not null default true,
  only_urgent boolean not null default false,
  send_hour smallint not null default 7 check (send_hour between 0 and 23),
  timezone text not null default 'America/Chicago',
  last_sent_on date,
  last_test_at timestamptz,
  updated_at timestamptz not null default now()
);
alter table public.alert_settings enable row level security;
drop policy if exists "owner access" on public.alert_settings;
create policy "owner access" on public.alert_settings for all to authenticated
  using (exists (select 1 from public.businesses b where b.id = alert_settings.business_id and b.owner_id = auth.uid()))
  with check (exists (select 1 from public.businesses b where b.id = alert_settings.business_id and b.owner_id = auth.uid()));

-- ============ PART 2a: create the shared secret ============
-- Run this, then copy the long value it shows into Edge Functions -> Secrets as DIGEST_SECRET.
-- select vault.create_secret(replace(gen_random_uuid()::text, '-', '') || replace(gen_random_uuid()::text, '-', ''), 'digest_secret');
-- select decrypted_secret from vault.decrypted_secrets where name = 'digest_secret';

-- ============ PART 2b: run the digest every hour ============
-- (The function itself decides which businesses are at their chosen send time.)
-- create extension if not exists pg_cron;
-- create extension if not exists pg_net;
-- select cron.schedule('stockwatch-morning-email', '0 * * * *', $job$
--   select net.http_post(
--     url := 'https://watmifdjgtbavzynbcaa.supabase.co/functions/v1/morning-digest',
--     headers := jsonb_build_object(
--       'Content-Type', 'application/json',
--       'x-digest-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'digest_secret')
--     ),
--     body := '{}'::jsonb,
--     timeout_milliseconds := 60000
--   );
-- $job$);
