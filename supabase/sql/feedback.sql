-- Stockwatch: Send feedback (Help page).
-- Anyone signed in can send a message. Nobody can read, change or delete messages from the app:
-- you read them in Supabase, Table Editor, feedback (the dashboard isn't limited by these rules).
-- Safe to run more than once.

create table if not exists public.feedback (
  id uuid primary key default gen_random_uuid(),
  created_at timestamptz not null default now(),
  user_id uuid default auth.uid(),
  business_id uuid references public.businesses(id) on delete set null,
  message text not null check (length(message) between 3 and 4000),
  page text,
  version text,
  role text,
  device text
);

alter table public.feedback enable row level security;

drop policy if exists "send feedback" on public.feedback;
create policy "send feedback" on public.feedback
  for insert to authenticated
  with check (user_id = auth.uid());

revoke all on public.feedback from anon;
revoke select, update, delete on public.feedback from authenticated;
grant insert on public.feedback to authenticated;
