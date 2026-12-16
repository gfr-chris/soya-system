-- These definitions can be rerun if a prior SQL Editor attempt created only part of 0012.
create or replace function public.inventory_stock_summary()
returns table (
  product_id uuid,
  code text,
  name text,
  reorder_threshold numeric,
  stock_count numeric,
  last_movement timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  select
    p.id,
    p.code,
    p.name,
    p.reorder_threshold,
    sum(m.quantity_delta),
    max(m.created_at)
  from public.products p
  left join public.inventory_movements m on m.product_id = p.id
  where p.stock_tracked
  group by p.id
  order by p.sort_order;
$$;

revoke all on function public.inventory_stock_summary() from public, anon;
grant execute on function public.inventory_stock_summary() to authenticated;

create or replace function public.dashboard_summary(p_period_id uuid)
returns table (
  period_label text,
  customer_count bigint,
  outstanding numeric,
  sago_total numeric,
  balde_quantity numeric,
  soya_multiplier numeric,
  soya_adder numeric,
  low_stock_names text[]
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with current_period as (
    select p.id, p.label
    from public.periods p
    where p.id = p_period_id and p.status = 'open'
  ),
  item_totals as (
    select
      li.account_id,
      sum(li.line_amount) as charges,
      sum(li.quantity) filter (where p.code = 'balde') as balde_quantity,
      sum(li.manual_amount) filter (where p.code = 'sago') as sago_total
    from public.ledger_items li
    join public.customer_period_accounts a
      on a.id = li.account_id and a.period_id = p_period_id
    join public.customers c
      on c.id = a.customer_id and c.status = 'active'
    join public.products p on p.id = li.product_id
    group by li.account_id
  ),
  payment_totals as (
    select p.account_id, sum(p.amount_received) as amount_received
    from public.payments p
    join public.customer_period_accounts a
      on a.id = p.account_id and a.period_id = p_period_id
    join public.customers c
      on c.id = a.customer_id and c.status = 'active'
    group by p.account_id
  ),
  account_totals as (
    select
      count(*) as customer_count,
      coalesce(sum(greatest(
        a.opening_balance + coalesce(i.charges, 0) - coalesce(pay.amount_received, 0),
        0
      )), 0) as outstanding,
      coalesce(sum(i.sago_total), 0) as sago_total,
      coalesce(sum(i.balde_quantity), 0) as balde_quantity
    from public.customer_period_accounts a
    join public.customers c on c.id = a.customer_id and c.status = 'active'
    left join item_totals i on i.account_id = a.id
    left join payment_totals pay on pay.account_id = a.id
    where a.period_id = p_period_id
  ),
  stock_movements as (
    select m.product_id, sum(m.quantity_delta) as stock_count
    from public.inventory_movements m
    group by m.product_id
  ),
  stock_totals as (
    select coalesce(
      array_agg(p.name order by p.sort_order) filter (
        where s.stock_count is not null
          and (s.stock_count <= 0 or s.stock_count <= coalesce(p.reorder_threshold, 0))
      ),
      array[]::text[]
    ) as low_stock_names
    from public.products p
    left join stock_movements s on s.product_id = p.id
    where p.stock_tracked
  )
  select
    cp.label,
    a.customer_count,
    a.outstanding,
    a.sago_total,
    a.balde_quantity,
    coalesce((setting.value_json ->> 'multiplier')::numeric, 1),
    coalesce((setting.value_json ->> 'adder')::numeric, 0),
    s.low_stock_names
  from current_period cp
  cross join account_totals a
  cross join stock_totals s
  left join public.app_settings setting on setting.key = 'soya_bean_formula';
$$;

revoke all on function public.dashboard_summary(uuid) from public, anon;
grant execute on function public.dashboard_summary(uuid) to authenticated;
