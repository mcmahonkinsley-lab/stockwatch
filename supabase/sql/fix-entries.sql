-- Stockwatch: fixing mistakes, and deliveries without a cost.
-- 1. Receiving with no cost (staff can't see costs, or nobody typed one) used to record $0, which
--    understated food cost. Now a missing cost uses the product's average cost, like everywhere else.
-- 2. reverse_movement: owners and managers can remove a wrong entry from a product's history.
--    Sold / used / thrown away: the stock is put back. A menu item sale also puts back its ingredients.
--    A delivery: removed, as long as none of it has been used yet (otherwise: Correct count).
--    Count corrections can't be removed this way: count that product again.
-- Run after money-lockdown.sql. Safe to run more than once.

create or replace function public.receive_stock(p_product uuid, p_qty numeric, p_cost numeric default 0,
  p_exp date default null, p_supplier text default null)
returns uuid language plpgsql security definer set search_path = public as $$
declare biz uuid; pname text; mid uuid; c numeric := nullif(p_cost, 0);
begin
  if p_qty is null or p_qty <= 0 then raise exception 'Quantity must be greater than zero'; end if;
  select business_id, name into biz, pname from products where id = p_product;
  if biz is null or not public.sw_can_access(biz) then raise exception 'Product not found'; end if;
  -- A null cost is filled in with the average by the sw_fill_money trigger.
  insert into batches (business_id, product_id, qty, cost, exp, supplier)
  values (biz, p_product, p_qty, c, p_exp, p_supplier);
  insert into movements (business_id, product_id, product_name, type, qty, value, reason, created_at)
  values (biz, p_product, pname, 'received', p_qty, p_qty * c, p_supplier, now())
  returning id into mid;
  return mid;
end $$;
revoke all on function public.receive_stock(uuid, numeric, numeric, date, text) from public, anon;
grant execute on function public.receive_stock(uuid, numeric, numeric, date, text) to authenticated;

create or replace function public.reverse_movement(p_id uuid)
returns text language plpgsql security definer set search_path = public as $$
declare m record; bid uuid; r record; n int := 0;
begin
  select * into m from movements where id = p_id;
  if m.id is null or not public.sw_can_manage(m.business_id) then
    raise exception 'Entry not found';
  end if;
  if m.type = 'adjusted' then
    raise exception 'To change a count, count that product again.';
  end if;

  if m.type = 'received' then
    -- The batch this delivery created, untouched (same amount, received at the same moment).
    select id into bid from batches
     where product_id = m.product_id and qty = m.qty
       and received_at between m.created_at - interval '5 minutes' and m.created_at + interval '5 minutes'
     order by abs(extract(epoch from received_at - m.created_at)) limit 1;
    if bid is null then
      raise exception 'Some of this delivery has already been used, sold or counted, so it can''t be removed. Use Correct count on the product instead.';
    end if;
    delete from batches where id = bid;
    delete from movements where id = m.id;
    return 'Delivery removed';
  end if;

  if m.type not in ('sold', 'used', 'wasted') then
    raise exception 'This entry can''t be removed.';
  end if;

  -- Put the stock back as a batch at what it cost (no expiry date: the original dates are gone).
  if m.product_id is not null then
    insert into batches (business_id, product_id, qty, cost, exp, supplier)
    values (m.business_id, m.product_id, m.qty,
            case when m.qty > 0 and m.value > 0 then round(m.value / m.qty, 4) end, null, 'Put back');
  end if;

  -- A menu item sale: put back each ingredient it used (the closest matching row per ingredient).
  if m.product_id is null and m.menu_item_id is not null then
    for r in
      select distinct on (product_id) * from movements
       where business_id = m.business_id and type = 'used' and product_id is not null
         and (menu_item_id = m.menu_item_id or reason = 'Menu: ' || m.product_name)
         and created_at between m.created_at - interval '2 minutes' and m.created_at + interval '5 seconds'
       order by product_id, abs(extract(epoch from created_at - m.created_at))
    loop
      insert into batches (business_id, product_id, qty, cost, exp, supplier)
      values (r.business_id, r.product_id, r.qty,
              case when r.qty > 0 and r.value > 0 then round(r.value / r.qty, 4) end, null, 'Put back');
      delete from movements where id = r.id;
      n := n + 1;
    end loop;
  end if;

  delete from movements where id = m.id;
  return case when n > 0 then 'Sale removed and ' || n || ' ingredients put back' else 'Entry removed and stock put back' end;
end $$;
revoke all on function public.reverse_movement(uuid) from public, anon;
grant execute on function public.reverse_movement(uuid) to authenticated;
