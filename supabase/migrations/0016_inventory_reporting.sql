-- Inventory counts are stored in base units: individual cups/packets/bottles and kilograms.
-- The report converts them to packs, bundles and sacks for display. Sales are consumed only
-- from closed periods, so edits to the open ledger never change the saved stock count.

insert into public.products (
  code, name, unit, pricing_mode, current_price, reorder_threshold, stock_tracked, active, sort_order
) values (
  'soya_beans_stock', 'Soya Beans', 'kg', 'unit_price', 0, 0, true, false, 13
)
on conflict (code) do update
set name = excluded.name,
    unit = excluded.unit,
    pricing_mode = 'unit_price',
    current_price = coalesce(public.products.current_price, 0),
    stock_tracked = true,
    active = false,
    sort_order = excluded.sort_order;

update public.products set unit = 'packet' where code = 'sugar';

create index if not exists inventory_movements_product_created_idx
  on public.inventory_movements (product_id, created_at desc);

drop function if exists public.inventory_stock_summary();

create function public.inventory_stock_summary()
returns table (
  product_id uuid,
  code text,
  name text,
  unit text,
  reorder_threshold numeric,
  stock_count numeric,
  used_last_period numeric,
  last_movement timestamptz
)
language sql
stable
security invoker
set search_path = public, pg_temp
as $$
  with tracked_products as (
    select p.id, p.code, p.name, p.unit, p.reorder_threshold, p.sort_order
    from public.products p
    where p.stock_tracked
  ),
  opening as (
    select distinct on (m.product_id)
      m.product_id, m.quantity_delta, m.created_at
    from public.inventory_movements m
    join tracked_products p on p.id = m.product_id
    where m.movement_type = 'opening'
    order by m.product_id, m.created_at desc, m.id desc
  ),
  movement_summary as (
    select
      m.product_id,
      count(*) as movement_count,
      min(m.created_at) as first_movement,
      max(m.created_at) as last_movement,
      coalesce(sum(m.quantity_delta) filter (where m.movement_type = 'manual_adjustment'), 0) as adjustments
    from public.inventory_movements m
    join tracked_products p on p.id = m.product_id
    group by m.product_id
  ),
  period_usage as (
    select
      stock_item.id as product_id,
      period.id as period_id,
      period.ends_at,
      sum(case
        when sold_product.code = 'balde' then
          greatest(coalesce(li.quantity, 0) + coalesce(li.balde_adjustment, 0), 0) / 1.5
        else coalesce(li.quantity, 0)
      end) as quantity_used
    from public.ledger_items li
    join public.customer_period_accounts account on account.id = li.account_id
    join public.periods period on period.id = account.period_id and period.status = 'closed'
    join public.products sold_product on sold_product.id = li.product_id
    join tracked_products stock_item on (
      (sold_product.code like 'cup\_%' escape '\' and stock_item.code = sold_product.code)
      or (sold_product.code = 'sugar' and stock_item.code = 'sugar')
      or (sold_product.code in ('bottle', 'bottle_soya') and stock_item.code = 'bottle')
      or (sold_product.code = 'balde' and stock_item.code = 'soya_beans_stock')
    )
    group by stock_item.id, period.id, period.ends_at
  ),
  recent_period as (
    select p.id
    from public.periods p
    where p.status = 'closed'
    order by p.ends_at desc nulls last, p.created_at desc
    limit 1
  ),
  product_usage as (
    select
      p.id as product_id,
      coalesce(sum(u.quantity_used) filter (
        where u.ends_at > coalesce(o.created_at, m.first_movement)
      ), 0) as used_since_count,
      coalesce(sum(u.quantity_used) filter (where u.period_id = rp.id), 0) as used_last_period,
      max(u.ends_at) filter (
        where u.quantity_used <> 0 and u.ends_at > coalesce(o.created_at, m.first_movement)
      ) as last_usage
    from tracked_products p
    left join opening o on o.product_id = p.id
    left join movement_summary m on m.product_id = p.id
    left join period_usage u on u.product_id = p.id
    left join recent_period rp on true
    group by p.id, o.created_at, m.first_movement, rp.id
  )
  select
    p.id,
    p.code,
    p.name,
    p.unit,
    p.reorder_threshold,
    case when coalesce(m.movement_count, 0) = 0 then null else
      coalesce(o.quantity_delta, m.adjustments)
      + case when o.created_at is null then 0 else coalesce((
        select sum(after_opening.quantity_delta)
        from public.inventory_movements after_opening
        where after_opening.product_id = p.id
          and after_opening.movement_type = 'manual_adjustment'
          and after_opening.created_at > o.created_at
      ), 0) end
      - coalesce(u.used_since_count, 0)
    end,
    coalesce(u.used_last_period, 0),
    greatest(m.last_movement, u.last_usage)
  from tracked_products p
  left join opening o on o.product_id = p.id
  left join movement_summary m on m.product_id = p.id
  left join product_usage u on u.product_id = p.id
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
  stock_totals as (
    select coalesce(
      array_agg(s.name order by s.name) filter (
        where s.stock_count is not null
          and s.stock_count / case
            when s.code like 'cup\_%' escape '\' then 50
            when s.code = 'bottle' then 220
            when s.code = 'soya_beans_stock' then 50
            else 1
          end <= coalesce(s.reorder_threshold, 0)
      ),
      array[]::text[]
    ) as low_stock_names
    from public.inventory_stock_summary() s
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

notify pgrst, 'reload schema';
