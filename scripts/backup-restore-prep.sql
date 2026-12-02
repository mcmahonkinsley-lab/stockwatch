-- Gets an empty Postgres ready to receive a Stockwatch backup: the few Supabase pieces that
-- Stockwatch's tables and rules refer to (the sign-in roles, the auth schema and its helper functions).
-- Used by the nightly backup's restore check; also the first step of restoring by hand (BACKUPS.md).
-- Restoring into a new Supabase project doesn't need this file: Supabase already has all of it.
do $$
begin
  if not exists (select from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select from pg_roles where rolname = 'service_role') then create role service_role nologin bypassrls; end if;
end $$;

create schema if not exists auth;
create schema if not exists extensions;
-- Supabase keeps these in the "extensions" schema; some column defaults may use them.
do $$
begin
  create extension if not exists "uuid-ossp" with schema extensions;
  create extension if not exists pgcrypto with schema extensions;
exception when others then
  raise notice 'extensions not available here: %', sqlerrm;
end $$;

create table if not exists auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
create or replace function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
create or replace function auth.role() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claim.role', true), '') $$;
create or replace function auth.email() returns text language sql stable as $$
  select nullif(current_setting('request.jwt.claim.email', true), '') $$;
create or replace function auth.jwt() returns jsonb language sql stable as $$
  select coalesce(nullif(current_setting('request.jwt.claims', true), ''), '{}')::jsonb $$;
grant usage on schema public, auth, extensions to anon, authenticated, service_role;
