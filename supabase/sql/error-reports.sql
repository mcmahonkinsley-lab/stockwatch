-- Stockwatch: automatic error reports (js/errors.js).
-- When something breaks on someone's phone, the app saves a short report here. Anyone signed in can
-- send one; nobody can read, change or delete them from the app. Read them in Supabase:
--   Table Editor, app_errors (newest first), or SQL Editor:  select * from error_summary;
-- Safe to run more than once.

create table if not exists public.app_errors (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  happened_at timestamptz,
  user_id uuid default auth.uid(),
  business_id uuid references public.businesses(id) on delete set null,
  kind text check (kind in ('script', 'promise', 'page', 'shown', 'outbox')),
  message text not null check (length(message) between 1 and 1000),
  stack text check (length(stack) <= 3000),
  page text check (length(page) <= 40),
  version text check (length(version) <= 40),
  role text check (length(role) <= 20),
  online boolean,
  path text check (length(path) <= 200),
  device text check (length(device) <= 200)
);
create index if not exists app_errors_created on public.app_errors (created_at desc);

alter table public.app_errors enable row level security;

drop policy if exists "send error reports" on public.app_errors;
create policy "send error reports" on public.app_errors
  for insert to authenticated
  with check (user_id = auth.uid());

revoke all on public.app_errors from anon;
revoke select, update, delete on public.app_errors from authenticated;
grant insert on public.app_errors to authenticated;

-- One row per problem: how often, how many people, when last seen. For you only (dashboard).
create or replace view public.error_summary as
select kind,
       message,
       count(*) as times,
       count(distinct user_id) as people,
       max(created_at) as last_seen,
       max(version) as latest_version
from public.app_errors
where created_at > now() - interval '30 days'
group by kind, message
order by max(created_at) desc;
revoke all on public.error_summary from anon, authenticated;

-- Keep the table small: reports older than 90 days are removed every night.
do $$
begin
  if exists (select 1 from pg_extension where extname = 'pg_cron') then
    perform cron.unschedule('stockwatch-old-errors')
      where exists (select 1 from cron.job where jobname = 'stockwatch-old-errors');
    perform cron.schedule('stockwatch-old-errors', '17 3 * * *',
      $c$delete from public.app_errors where created_at < now() - interval '90 days'$c$);
  end if;
end $$;
