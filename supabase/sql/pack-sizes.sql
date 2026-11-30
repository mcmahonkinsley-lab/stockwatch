-- Stockwatch pack sizes. Run once in the Supabase SQL Editor.
-- A product stocked in bottles can say it "comes in" cases of 24, so a delivery of 2 cases adds 48 bottles.
alter table public.products add column if not exists pack_unit text;
alter table public.products add column if not exists pack_size numeric check (pack_size is null or pack_size > 0);
