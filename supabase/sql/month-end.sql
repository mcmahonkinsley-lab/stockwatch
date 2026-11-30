-- Stockwatch month-end report. Run once in the Supabase SQL Editor, after money-lockdown.sql. Safe to run again.
--
-- For a month it works out, in the location's time zone:
--   opening stock value + purchases - closing stock value = cost of food used (what accountants call COGS)
-- Stock values on past dates are rebuilt from history: today's stock, minus what came in since, plus what
-- went out since. Doing a stock count around month end makes the numbers exact.

alter table public.alert_settings add column if not exists monthly_enabled boolean not null default true;
alter table public.alert_settings add column if not exists last_monthly_on date;

-- The numbers. Used by the owner's report (through sw_month_report) and by the monthly email (service role).
create or replace function public.sw_month_report_data(b uuid, month_start date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
declare
  tz text := coalesce((select timezone from alert_settings where business_id = b), 'America/Chicago');
  m date := date_trunc('month', month_start)::date;
  s timestamptz := (m::timestamp) at time zone tz;
  e timestamptz := ((m + interval '1 month')::timestamp) at time zone tz;
  ps timestamptz := ((m - interval '1 month')::timestamp) at time zone tz;
  e_now timestamptz := least(e, now());
  result jsonb;
begin
  with
  -- How each history row changed stock (quantity and cost value).
  d as (
    select mv.product_id, mv.type, mv.reason, mv.created_at,
           coalesce(mv.revenue, 0) as revenue,
           case when mv.type = 'received' or (mv.type = 'adjusted' and mv.reason = 'Count up') then 1
                when mv.type in ('sold', 'used', 'wasted') or (mv.type = 'adjusted' and mv.reason = 'Count down') then -1
                else 0 end as dir,
           mv.qty, coalesce(mv.value, 0) as value
      from movements mv where mv.business_id = b and mv.product_id is not null
  ),
  cur as (
    select product_id, sum(qty) as q, sum(qty * coalesce(cost, 0)) as v from batches where business_id = b group by product_id
  ),
  per as (
    select p.id, p.name, p.unit,
      coalesce(c.q, 0) - coalesce(sum(d.dir * d.qty) filter (where d.created_at >= s), 0) as open_q,
      coalesce(c.v, 0) - coalesce(sum(d.dir * d.value) filter (where d.created_at >= s), 0) as open_v,
      coalesce(c.q, 0) - coalesce(sum(d.dir * d.qty) filter (where d.created_at >= e_now), 0) as close_q,
      coalesce(c.v, 0) - coalesce(sum(d.dir * d.value) filter (where d.created_at >= e_now), 0) as close_v,
      coalesce(sum(d.qty) filter (where d.type = 'received' and d.created_at >= s and d.created_at < e_now), 0) as bought_q,
      coalesce(sum(d.value) filter (where d.type = 'received' and d.created_at >= s and d.created_at < e_now), 0) as bought_v,
      coalesce(sum(d.qty) filter (where d.type in ('sold', 'used') and d.created_at >= s and d.created_at < e_now), 0) as used_q,
      coalesce(sum(d.value) filter (where d.type = 'sold' and d.created_at >= s and d.created_at < e_now), 0) as sold_v,
      coalesce(sum(d.value) filter (where d.type = 'used' and d.created_at >= s and d.created_at < e_now), 0) as used_v,
      coalesce(sum(d.qty) filter (where d.type = 'wasted' and d.created_at >= s and d.created_at < e_now), 0) as waste_q,
      coalesce(sum(d.value) filter (where d.type = 'wasted' and d.created_at >= s and d.created_at < e_now), 0) as waste_v,
      coalesce(sum(d.dir * d.qty) filter (where d.type = 'adjusted' and d.created_at >= s and d.created_at < e_now), 0) as adj_q,
      coalesce(sum(d.dir * d.value) filter (where d.type = 'adjusted' and d.created_at >= s and d.created_at < e_now), 0) as adj_v
    from products p
    left join cur c on c.product_id = p.id
    left join d on d.product_id = p.id
    where p.business_id = b
    group by p.id, p.name, p.unit, c.q, c.v
  ),
  tot as (
    select sum(open_v) open_v, sum(close_v) close_v, sum(bought_v) bought_v, sum(sold_v) sold_v, sum(used_v) used_v,
           sum(waste_v) waste_v, sum(greatest(-adj_v, 0)) shrink_v, sum(greatest(adj_v, 0)) found_v
      from (select open_v, close_v, bought_v, sold_v, used_v, waste_v, adj_v from per) x
  ),
  money_in as (
    select coalesce(sum(revenue) filter (where type = 'sold' and created_at >= s and created_at < e_now), 0) as revenue,
           coalesce(sum(value) filter (where type = 'wasted' and created_at >= ps and created_at < s), 0) as waste_prev,
           coalesce(sum(revenue) filter (where type = 'sold' and created_at >= ps and created_at < s), 0) as revenue_prev
      from movements where business_id = b
  ),
  -- Deliveries this month that cost 10% or more per unit than the delivery before.
  rc as (
    select product_id, created_at, value / nullif(qty, 0) as unit_cost,
           lag(value / nullif(qty, 0)) over (partition by product_id order by created_at) as prev_cost
      from movements where business_id = b and type = 'received' and qty > 0 and value > 0 and product_id is not null
  ),
  ups as (
    select distinct on (rc.product_id) p.name, rc.prev_cost, rc.unit_cost
      from rc join products p on p.id = rc.product_id
     where rc.created_at >= s and rc.created_at < e_now and rc.prev_cost > 0 and rc.unit_cost >= rc.prev_cost * 1.1
     order by rc.product_id, rc.created_at desc
  )
  select jsonb_build_object(
    'month', to_char(m, 'YYYY-MM'),
    'month_label', to_char(m, 'FMMonth YYYY'),
    'partial', e > now(),
    'opening_value', round(t.open_v, 2),
    'purchases', round(t.bought_v, 2),
    'closing_value', round(t.close_v, 2),
    'food_used', round(t.open_v + t.bought_v - t.close_v, 2),
    'sold_cost', round(t.sold_v, 2),
    'used_cost', round(t.used_v, 2),
    'waste', round(t.waste_v, 2),
    'count_shortfall', round(t.shrink_v, 2),
    'count_found', round(t.found_v, 2),
    'revenue', round(mi.revenue, 2),
    'food_cost_pct', case when mi.revenue > 0 then round((t.open_v + t.bought_v - t.close_v) / mi.revenue * 100, 1) end,
    'waste_prev', round(mi.waste_prev, 2),
    'revenue_prev', round(mi.revenue_prev, 2),
    'by_supplier', coalesce((select jsonb_agg(jsonb_build_object('supplier', sup, 'amount', round(amt, 2)) order by amt desc)
                               from (select coalesce(nullif(reason, ''), 'No supplier') sup, sum(value) amt from d
                                      where type = 'received' and created_at >= s and created_at < e_now group by 1) x), '[]'::jsonb),
    'top_waste', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'unit', unit, 'qty', round(waste_q, 2), 'value', round(waste_v, 2)) order by waste_v desc)
                             from (select * from per where waste_v > 0 order by waste_v desc limit 5) x), '[]'::jsonb),
    'price_increases', coalesce((select jsonb_agg(jsonb_build_object('name', name, 'from', round(prev_cost, 2), 'to', round(unit_cost, 2),
                                   'pct', round((unit_cost / prev_cost - 1) * 100))) from ups), '[]'::jsonb),
    'products', coalesce((select jsonb_agg(jsonb_build_object(
                    'name', name, 'unit', unit,
                    'open_qty', round(open_q, 2), 'open_value', round(open_v, 2),
                    'bought_qty', round(bought_q, 2), 'bought_value', round(bought_v, 2),
                    'used_qty', round(used_q, 2), 'waste_qty', round(waste_q, 2), 'count_adjust_qty', round(adj_q, 2),
                    'close_qty', round(close_q, 2), 'close_value', round(close_v, 2)) order by name)
                  from per where open_q <> 0 or close_q <> 0 or bought_q <> 0 or used_q <> 0 or waste_q <> 0 or adj_q <> 0), '[]'::jsonb)
  ) into result
  from tot t, money_in mi;
  return result;
end $$;
revoke all on function public.sw_month_report_data(uuid, date) from public, anon, authenticated;
grant execute on function public.sw_month_report_data(uuid, date) to service_role;

-- What the app calls: the owner's own locations only.
create or replace function public.sw_month_report(b uuid, month_start date) returns jsonb
language plpgsql stable security definer set search_path = public as $$
begin
  if not public.sw_is_owner(b) then raise exception 'Only the owner can see month-end numbers' using errcode = '42501'; end if;
  return public.sw_month_report_data(b, month_start);
end $$;
revoke all on function public.sw_month_report(uuid, date) from public, anon;
grant execute on function public.sw_month_report(uuid, date) to authenticated;
