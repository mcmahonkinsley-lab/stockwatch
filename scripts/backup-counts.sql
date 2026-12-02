-- What's in a Stockwatch database, for checking a backup restored completely.
-- One line each: "table <name> <rows>", then counts of security rules, functions, triggers and views.
-- Used by the nightly backup (.github/workflows/backup.yml) on both the live and the restored copy.
-- Read-only: the helper below is temporary and disappears when the connection closes.
create or replace function pg_temp.sw_rows(t text) returns bigint language plpgsql as $$
declare n bigint;
begin
  execute format('select count(*) from public.%I', t) into n;
  return n;
end $$;

select 'table ' || tablename || ' ' || pg_temp.sw_rows(tablename)
  from pg_tables where schemaname = 'public' order by tablename;

select 'policies ' || count(*) from pg_policies where schemaname = 'public';

-- Stockwatch's own functions (not ones that belong to an installed extension).
select 'functions ' || count(*)
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
 where n.nspname = 'public'
   and not exists (select 1 from pg_depend d where d.objid = p.oid and d.deptype = 'e');

select 'triggers ' || count(*)
  from pg_trigger t join pg_class c on c.oid = t.tgrelid join pg_namespace n on n.oid = c.relnamespace
 where n.nspname = 'public' and not t.tgisinternal;

select 'views ' || count(*) from pg_views where schemaname = 'public';
