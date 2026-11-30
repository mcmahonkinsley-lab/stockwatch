-- Stockwatch Square connection. Run once in the Supabase SQL Editor, after money-lockdown.sql. Safe to run again.
-- Square sales are pulled by the "square" Supabase function. Owners match Square item names to
-- Stockwatch products or menu items once; matched sales are recorded automatically from then on.

-- 1. The connection to each location's Square account. Tokens are readable only by Supabase functions
--    (row level security is on and there are no rules for signed-in users).
create table if not exists public.square_connections (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  merchant_id text,
  merchant_name text,
  environment text not null default 'sandbox',
  access_token text not null,
  refresh_token text,
  expires_at timestamptz,
  location_ids text[],
  last_sync_at timestamptz,
  last_error text,
  connected_by uuid,
  created_at timestamptz not null default now()
);
alter table public.square_connections enable row level security;

create table if not exists public.square_oauth_states (
  state text primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null,
  created_at timestamptz not null default now()
);
alter table public.square_oauth_states enable row level security;

-- 2. How Square item names map to Stockwatch. ignore = true means "not something we track".
create table if not exists public.square_item_map (
  business_id uuid not null references public.businesses(id) on delete cascade,
  square_name text not null,
  product_id uuid references public.products(id) on delete cascade,
  menu_item_id uuid references public.menu_items(id) on delete cascade,
  ignore boolean not null default false,
  primary key (business_id, square_name)
);
alter table public.square_item_map enable row level security;
drop policy if exists "owner reads matches" on public.square_item_map;
create policy "owner reads matches" on public.square_item_map for select to authenticated
  using (public.sw_is_owner(business_id));

-- 3. Square sale lines waiting for their item to be matched.
create table if not exists public.square_pending (
  external_ref text primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  square_name text not null,
  qty numeric not null,
  price_each numeric not null default 0,
  closed_at timestamptz not null
);
create index if not exists square_pending_business on public.square_pending (business_id, square_name);
alter table public.square_pending enable row level security;

-- 4. Every Square sale line is recorded once.
alter table public.movements add column if not exists external_ref text;
create unique index if not exists movements_external_ref on public.movements (external_ref) where external_ref is not null;

-- 5. Take stock oldest-first and return its cost. A shortfall (sold more than recorded) is costed at the
--    latest delivery price, so food cost stays right even when counts are behind.
create or replace function public.sw_take_fifo(p_product uuid, p_qty numeric) returns numeric
language plpgsql security definer set search_path = public as $$
declare b record; remaining numeric := p_qty; t numeric; v numeric := 0; last_cost numeric;
begin
  for b in select id, qty, cost from batches where product_id = p_product and qty > 0
           order by exp asc nulls last, received_at asc for update loop
    exit when remaining <= 0;
    t := least(remaining, b.qty); v := v + t * coalesce(b.cost, 0); remaining := remaining - t;
    if t >= b.qty then delete from batches where id = b.id; else update batches set qty = qty - t where id = b.id; end if;
  end loop;
  if remaining > 0 then
    select value / nullif(qty, 0) into last_cost from movements
     where product_id = p_product and type = 'received' and qty > 0 and value > 0 order by created_at desc limit 1;
    v := v + remaining * coalesce(last_cost, 0);
  end if;
  return v;
end $$;

-- 6. Record one sale line from Square: 'recorded', 'duplicate' (already recorded) or 'unmatched'.
--    A product sale takes that product out of stock; a menu item sale takes its recipe's ingredients.
create or replace function public.sw_record_external_sale(p_business uuid, p_ref text, p_product uuid, p_menu uuid,
  p_qty numeric, p_price numeric, p_at timestamptz, p_source text default 'Square')
returns text language plpgsql security definer set search_path = public as $$
declare pname text; v numeric := 0; part numeric; g record; need numeric;
begin
  if p_qty is null or p_qty <= 0 then return 'unmatched'; end if;
  if exists (select 1 from movements where external_ref = p_ref) then return 'duplicate'; end if;
  if p_product is not null then
    select name into pname from products where id = p_product and business_id = p_business;
    if pname is null then return 'unmatched'; end if;
    v := public.sw_take_fifo(p_product, p_qty);
    insert into movements (business_id, product_id, product_name, type, qty, value, reason, revenue, created_at, external_ref)
    values (p_business, p_product, pname, 'sold', p_qty, round(v, 2), p_source, round(coalesce(p_price, 0) * p_qty, 2), p_at, p_ref);
  elsif p_menu is not null then
    select name into pname from menu_items where id = p_menu and business_id = p_business;
    if pname is null then return 'unmatched'; end if;
    for g in select i.product_id, i.qty, p.name from menu_ingredients i join products p on p.id = i.product_id
              where i.menu_item_id = p_menu loop
      need := g.qty * p_qty;
      part := public.sw_take_fifo(g.product_id, need);
      v := v + part;
      insert into movements (business_id, product_id, product_name, type, qty, value, reason, revenue, created_at)
      values (p_business, g.product_id, g.name, 'used', need, round(part, 2), 'Menu: ' || pname, 0, p_at);
    end loop;
    insert into movements (business_id, product_id, product_name, type, qty, value, reason, revenue, menu_item_id, created_at, external_ref)
    values (p_business, null, pname, 'sold', p_qty, round(v, 2), p_source, round(coalesce(p_price, 0) * p_qty, 2), p_menu, p_at, p_ref);
  else
    return 'unmatched';
  end if;
  return 'recorded';
end $$;
revoke all on function public.sw_take_fifo(uuid, numeric) from public, anon, authenticated;
revoke all on function public.sw_record_external_sale(uuid, text, uuid, uuid, numeric, numeric, timestamptz, text) from public, anon, authenticated;
-- Only the Square function (which uses the service role) records sales directly.
grant execute on function public.sw_record_external_sale(uuid, text, uuid, uuid, numeric, numeric, timestamptz, text) to service_role;

-- 7. What the owner's Square card shows (never the tokens).
create or replace function public.sw_square_status(b uuid) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare c record;
begin
  if not public.sw_is_owner(b) then raise exception 'Only the owner can manage Square' using errcode = '42501'; end if;
  select merchant_name, environment, last_sync_at, last_error, created_at into c from square_connections where business_id = b;
  return jsonb_build_object(
    'connected', c.created_at is not null,
    'merchant_name', c.merchant_name,
    'environment', c.environment,
    'last_sync_at', c.last_sync_at,
    'last_error', c.last_error,
    'recorded_30d', (select count(*) from movements where business_id = b and reason = 'Square' and created_at > now() - interval '30 days'),
    'pending', coalesce((select jsonb_agg(jsonb_build_object('name', square_name, 'lines', n, 'qty', q) order by n desc)
                           from (select square_name, count(*) n, sum(qty) q from square_pending where business_id = b group by square_name) s), '[]'::jsonb)
  );
end $$;

-- 8. Match a Square item name (or ignore it), then record any of its sales that were waiting.
create or replace function public.sw_square_match(b uuid, p_name text, p_product uuid, p_menu uuid, p_ignore boolean default false)
returns integer language plpgsql security definer set search_path = public as $$
declare r record; n integer := 0;
begin
  if not public.sw_is_owner(b) then raise exception 'Only the owner can manage Square' using errcode = '42501'; end if;
  if p_product is not null and not exists (select 1 from products where id = p_product and business_id = b) then raise exception 'Unknown product'; end if;
  if p_menu is not null and not exists (select 1 from menu_items where id = p_menu and business_id = b) then raise exception 'Unknown menu item'; end if;
  insert into square_item_map (business_id, square_name, product_id, menu_item_id, ignore)
  values (b, p_name, p_product, p_menu, coalesce(p_ignore, false))
  on conflict (business_id, square_name) do update
    set product_id = excluded.product_id, menu_item_id = excluded.menu_item_id, ignore = excluded.ignore;
  for r in select * from square_pending where business_id = b and square_name = p_name order by closed_at loop
    if not coalesce(p_ignore, false) then
      if public.sw_record_external_sale(b, r.external_ref, p_product, p_menu, r.qty, r.price_each, r.closed_at) = 'recorded' then n := n + 1; end if;
    end if;
    delete from square_pending where external_ref = r.external_ref;
  end loop;
  return n;
end $$;

create or replace function public.sw_square_disconnect(b uuid) returns void
language plpgsql security definer set search_path = public as $$
begin
  if not public.sw_is_owner(b) then raise exception 'Only the owner can manage Square' using errcode = '42501'; end if;
  delete from square_connections where business_id = b;
  delete from square_oauth_states where business_id = b;
end $$;

revoke all on function public.sw_square_status(uuid) from public, anon;
revoke all on function public.sw_square_match(uuid, text, uuid, uuid, boolean) from public, anon;
revoke all on function public.sw_square_disconnect(uuid) from public, anon;
grant execute on function public.sw_square_status(uuid) to authenticated;
grant execute on function public.sw_square_match(uuid, text, uuid, uuid, boolean) to authenticated;
grant execute on function public.sw_square_disconnect(uuid) to authenticated;
