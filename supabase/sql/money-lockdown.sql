-- Stockwatch money lockdown. Run once in the Supabase SQL Editor, AFTER staff-accounts.sql.
-- Safe to run again. Afterwards:
--   staff    can still receive, count, sell, use and throw away stock, but the database never
--            gives them unit costs, cost values, sell prices or revenue.
--   managers see costs and sell prices, but not revenue.
--   owners   see everything.
-- The app reads stock through public.sw_load(), which removes the money fields each person may not see.
-- If you ever add a new column to products, batches, movements or menu_items, run this file again.

-- 1. Nobody reads money columns directly any more (the table rows are still readable, minus these columns).
do $$
declare
  t text;
  money text[];
  cols text;
begin
  for t, money in
    select * from (values
      ('products', array['sell_price']),
      ('batches', array['cost']),
      ('movements', array['value', 'revenue']),
      ('menu_items', array['price'])
    ) v(t, m)
  loop
    execute format('revoke select on public.%I from authenticated, anon', t);
    select string_agg(quote_ident(column_name), ', ') into cols
      from information_schema.columns
     where table_schema = 'public' and table_name = t and column_name <> all (money);
    execute format('grant select (%s) on public.%I to authenticated', cols, t);
  end loop;
end $$;

-- 2. One function returns a location's stock data with money removed by role.
create or replace function public.sw_load(b uuid, since timestamptz default null) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  r text := public.sw_role(b);
  costs boolean;
  is_owner boolean;
begin
  if r is null then raise exception 'You do not have access to this location' using errcode = '42501'; end if;
  costs := r in ('owner', 'manager');
  is_owner := r = 'owner';
  return jsonb_build_object(
    'role', r,
    'products', coalesce((select jsonb_agg(case when costs then to_jsonb(p) else to_jsonb(p) - 'sell_price' end)
                            from public.products p where p.business_id = b), '[]'::jsonb),
    'batches', coalesce((select jsonb_agg(case when costs then to_jsonb(x) else to_jsonb(x) - 'cost' end)
                           from public.batches x where x.business_id = b), '[]'::jsonb),
    'movements', coalesce((select jsonb_agg(
                              (case when costs then to_jsonb(m) else to_jsonb(m) - 'value' end)
                              - (case when is_owner then '' else 'revenue' end)
                              order by m.created_at desc)
                             from public.movements m
                            where m.business_id = b and (since is null or m.created_at >= since)), '[]'::jsonb),
    'menu_items', coalesce((select jsonb_agg(case when costs then to_jsonb(d) else to_jsonb(d) - 'price' end)
                              from public.menu_items d where d.business_id = b), '[]'::jsonb)
  );
end $$;
revoke all on function public.sw_load(uuid, timestamptz) from public, anon;
grant execute on function public.sw_load(uuid, timestamptz) to authenticated;

-- 3. When staff record something without a cost or price (they can't see them), the database fills it in
--    from the product's current average cost and sell price, so reports stay accurate.
create or replace function public.sw_fill_money() returns trigger
language plpgsql security definer set search_path = public as $$
declare
  avg_cost numeric;
  unit_price numeric;
begin
  if tg_table_name = 'batches' then
    if new.cost is null then
      select sum(qty * cost) / nullif(sum(qty), 0) into avg_cost
        from public.batches where product_id = new.product_id and qty > 0 and cost is not null;
      if avg_cost is null then
        select value / nullif(qty, 0) into avg_cost from public.movements
         where product_id = new.product_id and type = 'received' and qty > 0 and value > 0
         order by created_at desc limit 1;
      end if;
      new.cost := round(coalesce(avg_cost, 0), 4);
    end if;
  else
    if new.value is null then
      if new.product_id is not null then
        select sum(qty * cost) / nullif(sum(qty), 0) into avg_cost
          from public.batches where product_id = new.product_id and qty > 0 and cost is not null;
        if avg_cost is null then
          select value / nullif(qty, 0) into avg_cost from public.movements
           where product_id = new.product_id and type = 'received' and qty > 0 and value > 0
           order by created_at desc limit 1;
        end if;
      end if;
      new.value := round(coalesce(avg_cost, 0) * new.qty, 2);
    end if;
    if new.revenue is null then
      if new.type = 'sold' then
        if new.menu_item_id is not null then
          select price into unit_price from public.menu_items where id = new.menu_item_id;
        else
          select sell_price into unit_price from public.products where id = new.product_id;
        end if;
      end if;
      new.revenue := round(coalesce(unit_price, 0) * new.qty, 2);
    end if;
  end if;
  return new;
end $$;
-- Without a default, a missing cost/value/revenue arrives as NULL and gets filled in above
-- (a default of 0 would be stored as a real $0).
alter table public.batches alter column cost drop default;
alter table public.movements alter column value drop default;
alter table public.movements alter column revenue drop default;
drop trigger if exists sw_fill_money on public.batches;
create trigger sw_fill_money before insert on public.batches for each row execute function public.sw_fill_money();
drop trigger if exists sw_fill_money on public.movements;
create trigger sw_fill_money before insert on public.movements for each row execute function public.sw_fill_money();

-- 4. Stock functions run with their own rights (they read costs) and check access themselves.
create or replace function public.take_stock(p_product uuid, p_qty numeric, p_type text, p_reason text default null,
  p_price numeric default 0, p_created timestamptz default null, p_menu_item uuid default null)
returns jsonb language plpgsql security definer set search_path = public as $$
declare b record; remaining numeric := p_qty; t numeric; v numeric := 0; taken numeric; mid uuid; biz uuid; pname text; price numeric;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  if p_type not in ('sold', 'used', 'wasted') then raise exception 'Invalid movement type'; end if;
  select business_id, name, sell_price into biz, pname, price from products where id = p_product;
  if biz is null or not public.sw_can_access(biz) then raise exception 'Product not found'; end if;
  for b in select id, qty, cost from batches where product_id = p_product and qty > 0
           order by exp asc nulls last, received_at asc for update loop
    exit when remaining <= 0;
    t := least(remaining, b.qty); v := v + t * coalesce(b.cost, 0); remaining := remaining - t;
    if t >= b.qty then delete from batches where id = b.id; else update batches set qty = qty - t where id = b.id; end if;
  end loop;
  taken := p_qty - remaining;
  if taken <= 0 then raise exception 'No stock available for this product'; end if;
  insert into movements (business_id, product_id, product_name, type, qty, value, reason, revenue, menu_item_id, created_at)
  values (biz, p_product, pname, p_type, taken, v, p_reason,
          case when p_type = 'sold' then coalesce(nullif(p_price, 0), price, 0) * taken else 0 end,
          p_menu_item, coalesce(p_created, now()))
  returning id into mid;
  return jsonb_build_object('movement_id', mid, 'taken', taken,
                            'value', case when public.sw_can_manage(biz) then v else null end);
end $$;

create or replace function public.receive_stock(p_product uuid, p_qty numeric, p_cost numeric default 0,
  p_exp date default null, p_supplier text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare biz uuid; pname text; mid uuid;
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  select business_id, name into biz, pname from products where id = p_product;
  if biz is null or not public.sw_can_access(biz) then raise exception 'Product not found'; end if;
  insert into batches (business_id, product_id, qty, cost, exp, supplier)
  values (biz, p_product, p_qty, coalesce(p_cost, 0), p_exp, p_supplier);
  insert into movements (business_id, product_id, product_name, type, qty, value, reason, created_at)
  values (biz, p_product, pname, 'received', p_qty, p_qty * coalesce(p_cost, 0), p_supplier, now())
  returning id into mid;
  return mid;
end $$;
revoke all on function public.take_stock(uuid, numeric, text, text, numeric, timestamptz, uuid) from public, anon;
grant execute on function public.take_stock(uuid, numeric, text, text, numeric, timestamptz, uuid) to authenticated;
revoke all on function public.receive_stock(uuid, numeric, numeric, date, text) from public, anon;
grant execute on function public.receive_stock(uuid, numeric, numeric, date, text) to authenticated;

-- 5. Count history (short/over dollars) is for managers and owners; staff can still save counts.
drop policy if exists "team access" on public.stock_counts;
drop policy if exists "team saves counts" on public.stock_counts;
drop policy if exists "managers read counts" on public.stock_counts;
drop policy if exists "managers change counts" on public.stock_counts;
drop policy if exists "managers delete counts" on public.stock_counts;
create policy "team saves counts" on public.stock_counts for insert to authenticated
  with check (public.sw_can_access(business_id));
create policy "managers read counts" on public.stock_counts for select to authenticated
  using (public.sw_can_manage(business_id));
create policy "managers change counts" on public.stock_counts for update to authenticated
  using (public.sw_can_manage(business_id)) with check (public.sw_can_manage(business_id));
create policy "managers delete counts" on public.stock_counts for delete to authenticated
  using (public.sw_can_manage(business_id));

-- 6. Decision center records (with waste-dollar baselines) are the owner's.
drop policy if exists "team access" on public.decisions;
drop policy if exists "owner only" on public.decisions;
create policy "owner only" on public.decisions for all to authenticated
  using (public.sw_is_owner(business_id)) with check (public.sw_is_owner(business_id));
