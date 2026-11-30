-- A stand-in for the live Supabase database, used only by tests/database.test.mjs.
-- It recreates Supabase's auth pieces and Stockwatch's original tables, rules and stock functions,
-- so the real setup files in supabase/sql/ can be applied on top and checked.

-- Supabase basics
create role anon nologin;
create role authenticated nologin;
create role service_role nologin bypassrls;
create schema auth;
create table auth.users (id uuid primary key, email text, email_confirmed_at timestamptz);
create function auth.uid() returns uuid language sql stable as $$
  select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
grant usage on schema public, auth to anon, authenticated, service_role;
grant execute on function auth.uid() to anon, authenticated;

-- Original Stockwatch tables
create table public.businesses (id uuid primary key default gen_random_uuid(), owner_id uuid not null, name text not null, created_at timestamptz default now());
create table public.suppliers (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade, name text, email text, phone text, lead_days int default 2, notes text);
create table public.products (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade, name text not null, category text default 'Other', unit text default 'each', min_qty numeric default 0, sell_price numeric default 0, supplier_id uuid, created_at timestamptz default now());
create table public.batches (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade, product_id uuid references public.products(id) on delete cascade, qty numeric not null, cost numeric default 0, exp date, supplier text, received_at timestamptz default now());
create table public.movements (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade, product_id uuid, product_name text, type text not null, qty numeric not null, value numeric default 0, reason text, revenue numeric default 0, menu_item_id uuid, created_at timestamptz default now());
create table public.menu_items (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade, name text, price numeric default 0);
create table public.menu_ingredients (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade, menu_item_id uuid, product_id uuid, qty numeric);
create table public.decisions (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses(id) on delete cascade, key text, kind text, product_id uuid, title text, status text, acted_at timestamptz, baseline jsonb, created_at timestamptz default now(), unique (business_id, key));
grant select, insert, update, delete on all tables in schema public to anon, authenticated, service_role;
alter default privileges in schema public grant select, insert, update, delete on tables to anon, authenticated;
alter default privileges in schema public grant all on tables to service_role;

-- Original owner-only rules (as they were in the live database)
alter table public.businesses enable row level security;
create policy "own business" on public.businesses for all using (owner_id = auth.uid()) with check (owner_id = auth.uid());
do $$
declare t text;
begin
  foreach t in array array['suppliers', 'products', 'batches', 'movements', 'menu_items', 'menu_ingredients', 'decisions'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "owner access" on public.%I for all using (exists (select 1 from public.businesses b where b.id = %I.business_id and b.owner_id = auth.uid())) with check (exists (select 1 from public.businesses b where b.id = %I.business_id and b.owner_id = auth.uid()))', t, t, t);
  end loop;
end $$;

-- Original stock functions (security invoker), as they were in the live database
create function public.receive_stock(p_product uuid, p_qty numeric, p_cost numeric default 0, p_exp date default null, p_supplier text default null)
returns uuid language plpgsql set search_path to 'public' as $function$
declare biz uuid; pname text; mid uuid;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  select business_id, name into biz, pname from products where id = p_product;
  if biz is null then raise exception 'Product not found'; end if;
  insert into batches (business_id, product_id, qty, cost, exp, supplier) values (biz, p_product, p_qty, coalesce(p_cost, 0), p_exp, p_supplier);
  insert into movements (business_id, product_id, product_name, type, qty, value, reason, created_at)
  values (biz, p_product, pname, 'received', p_qty, p_qty * coalesce(p_cost, 0), p_supplier, now()) returning id into mid;
  return mid;
end $function$;
create function public.take_stock(p_product uuid, p_qty numeric, p_type text, p_reason text default null, p_price numeric default 0, p_created timestamptz default null, p_menu_item uuid default null)
returns jsonb language plpgsql set search_path to 'public' as $function$
declare b record; remaining numeric := p_qty; t numeric; v numeric := 0; taken numeric; mid uuid; biz uuid; pname text;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  if p_type not in ('sold','used','wasted') then raise exception 'Invalid movement type'; end if;
  select business_id, name into biz, pname from products where id = p_product;
  if biz is null then raise exception 'Product not found'; end if;
  for b in select id, qty, cost from batches where product_id = p_product and qty > 0 order by exp asc nulls last, received_at asc for update loop
    exit when remaining <= 0;
    t := least(remaining, b.qty); v := v + t * coalesce(b.cost, 0); remaining := remaining - t;
    if t >= b.qty then delete from batches where id = b.id; else update batches set qty = qty - t where id = b.id; end if;
  end loop;
  taken := p_qty - remaining;
  if taken <= 0 then raise exception 'No stock available for this product'; end if;
  insert into movements (business_id, product_id, product_name, type, qty, value, reason, revenue, menu_item_id, created_at)
  values (biz, p_product, pname, p_type, taken, v, p_reason, case when p_type = 'sold' then coalesce(p_price, 0) * taken else 0 end, p_menu_item, coalesce(p_created, now()))
  returning id into mid;
  return jsonb_build_object('movement_id', mid, 'taken', taken, 'value', v);
end $function$;
grant execute on all functions in schema public to anon, authenticated;
