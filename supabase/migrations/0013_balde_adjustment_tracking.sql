do $$
declare
  v_missing text[] := array[]::text[];
begin
  if to_regprocedure('public.save_ledger_entry(uuid,jsonb,numeric,boolean)') is null then
    v_missing := array_append(v_missing, 'save_ledger_entry (0003)');
  end if;
  if to_regprocedure('public.save_historical_ledger_entries(uuid,jsonb)') is null
     and to_regprocedure('public.save_historical_ledger_entries_before_balde_adjustments(uuid,jsonb)') is null then
    v_missing := array_append(v_missing, 'save_historical_ledger_entries (0010)');
  end if;
  if to_regprocedure('public.restore_full_backup(jsonb,text)') is null
     and to_regprocedure('public.restore_full_backup_before_balde_adjustments(jsonb,text)') is null then
    v_missing := array_append(v_missing, 'restore_full_backup (0005)');
  end if;
  if to_regprocedure('public.restore_period_snapshot(uuid,text)') is null
     and to_regprocedure('public.restore_period_snapshot_before_balde_adjustments(uuid,text)') is null then
    v_missing := array_append(v_missing, 'restore_period_snapshot (0004)');
  end if;
  if cardinality(v_missing) > 0 then
    raise exception 'Missing prerequisite functions: %. Apply those migrations before retrying 0013.', array_to_string(v_missing, ', ');
  end if;
end;
$$;

alter table public.ledger_items
  add column if not exists balde_adjustment numeric(10,2) not null default 0;

do $$
begin
  if not exists (
    select 1 from pg_constraint
    where conrelid = 'public.ledger_items'::regclass
      and conname = 'ledger_items_balde_adjustment_quarter_check'
  ) then
    alter table public.ledger_items
      add constraint ledger_items_balde_adjustment_quarter_check
      check (balde_adjustment * 4 = trunc(balde_adjustment * 4));
  end if;
end;
$$;

create or replace function public.recalculate_balde_line_amount() returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_code text;
begin
  select code into v_code from public.products where id = new.product_id;
  if v_code = 'balde' then
    if new.pricing_mode_snapshot <> 'unit_price'
       or new.quantity is null
       or new.quantity * 4 <> trunc(new.quantity * 4)
       or new.quantity + new.balde_adjustment < 0 then
      raise exception 'Invalid Balde quantity or adjustment';
    end if;
    new.line_amount := round((new.quantity + new.balde_adjustment) * new.unit_price_snapshot, 2);
  elsif new.balde_adjustment <> 0 then
    raise exception 'Balde adjustments can only be saved on a Balde line';
  end if;
  return new;
end;
$$;

drop trigger if exists ledger_items_recalculate_balde on public.ledger_items;
create trigger ledger_items_recalculate_balde
  before insert or update on public.ledger_items
  for each row execute function public.recalculate_balde_line_amount();

alter table public.ledger_items enable row level security;

create or replace function public.apply_balde_adjustment(
  p_account_id uuid,
  p_delta numeric,
  p_expected_status text
) returns numeric
language plpgsql
security definer
set search_path = public
as $$
declare
  v_account_status text;
  v_period_status text;
  v_item public.ledger_items;
  v_new_adjustment numeric;
begin
  if not public.is_staff_plus() then
    raise exception 'forbidden';
  end if;
  if p_delta is null or p_delta = 0 or p_delta * 4 <> trunc(p_delta * 4) then
    raise exception 'Balde adjustments must use non-zero 0.25 increments';
  end if;
  if p_expected_status not in ('open', 'closed') then
    raise exception 'Invalid period status';
  end if;

  select a.status, p.status
  into v_account_status, v_period_status
  from public.customer_period_accounts a
  join public.periods p on p.id = a.period_id
  where a.id = p_account_id
  for update of a;
  if not found or v_account_status <> p_expected_status or v_period_status <> p_expected_status then
    raise exception 'Account is not in the expected period';
  end if;

  select li.* into v_item
  from public.ledger_items li
  join public.products product on product.id = li.product_id and product.code = 'balde'
  where li.account_id = p_account_id
  for update of li;
  if not found then
    raise exception 'Save the original Balde order before adjusting it';
  end if;

  v_new_adjustment := v_item.balde_adjustment + p_delta;
  if v_item.quantity + v_new_adjustment < 0 then
    raise exception 'Balde adjustment cannot make the total quantity negative';
  end if;

  update public.ledger_items
  set balde_adjustment = v_new_adjustment,
      saved_by = auth.uid(),
      saved_at = now()
  where id = v_item.id;

  insert into public.audit_logs (
    actor_user_id, action, entity_type, entity_id, before_json, after_json
  ) values (
    auth.uid(), 'ledger.balde_adjustment', 'ledger_item', v_item.id::text,
    jsonb_build_object(
      'original_quantity', v_item.quantity,
      'adjustment', v_item.balde_adjustment,
      'total_quantity', v_item.quantity + v_item.balde_adjustment
    ),
    jsonb_build_object(
      'original_quantity', v_item.quantity,
      'adjustment', v_new_adjustment,
      'total_quantity', v_item.quantity + v_new_adjustment,
      'change', p_delta
    )
  );
  return v_new_adjustment;
end;
$$;

revoke all on function public.apply_balde_adjustment(uuid, numeric, text) from public, anon, authenticated;

create or replace function public.save_ledger_entries(p_entries jsonb) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry jsonb;
  v_account_id uuid;
  v_old_opening numeric;
  v_new_opening numeric;
  v_opening_balance numeric;
  v_original_quantity numeric;
  v_existing_adjustment numeric;
  v_requested_quantity numeric;
  v_delta numeric;
  v_payment numeric;
  v_due numeric;
  v_total_paid numeric;
  v_previous_overpayment numeric;
  v_new_overpayment numeric;
  v_incremental_overpayment numeric;
  v_payment_id uuid;
  v_marked boolean;
  v_balde_id uuid;
  v_preapplied_accounts uuid[] := array[]::uuid[];
  v_saved integer := 0;
begin
  if not public.is_staff_plus() then
    raise exception 'forbidden';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception 'Ledger entries must be a non-empty array';
  end if;

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    if jsonb_typeof(v_entry) <> 'object'
       or (v_entry - array['accountId', 'values', 'payment', 'markChange', 'openingBalance', 'baldeAdjustment']) <> '{}'::jsonb
       or (v_entry ? 'baldeAdjustment' and jsonb_typeof(v_entry->'baldeAdjustment') <> 'number') then
      raise exception 'Invalid ledger entry in batch';
    end if;
  end loop;

  select id into v_balde_id from public.products where code = 'balde';
  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    v_delta := coalesce((v_entry->>'baldeAdjustment')::numeric, 0);
    if v_delta = 0 then
      continue;
    end if;
    if v_balde_id is null
       or jsonb_typeof(v_entry->'values') <> 'object'
       or not ((v_entry->'values') ? v_balde_id::text)
       or jsonb_typeof(v_entry->'values'->v_balde_id::text) <> 'number'
       or v_delta * 4 <> trunc(v_delta * 4) then
      raise exception 'Invalid Balde adjustment';
    end if;
    v_account_id := (v_entry->>'accountId')::uuid;
    v_requested_quantity := (v_entry->'values'->>v_balde_id::text)::numeric;
    perform a.id
    from public.customer_period_accounts a
    join public.periods p on p.id = a.period_id
    where a.id = v_account_id and a.status = 'open' and p.status = 'open'
    for update of a;
    if not found then
      raise exception 'Account is not in the open period';
    end if;
    select li.quantity, li.balde_adjustment
    into v_original_quantity, v_existing_adjustment
    from public.ledger_items li
    where li.account_id = v_account_id and li.product_id = v_balde_id
    for update;
    if found and v_requested_quantity + v_existing_adjustment < 0 then
      perform public.apply_balde_adjustment(v_account_id, v_delta, 'open');
      v_preapplied_accounts := array_append(v_preapplied_accounts, v_account_id);
    end if;
  end loop;

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    if jsonb_typeof(v_entry) <> 'object'
       or not (v_entry ?& array['accountId', 'values', 'payment', 'markChange'])
       or (v_entry - array['accountId', 'values', 'payment', 'markChange', 'openingBalance', 'baldeAdjustment']) <> '{}'::jsonb
       or jsonb_typeof(v_entry->'values') <> 'object'
       or jsonb_typeof(v_entry->'payment') <> 'number'
       or jsonb_typeof(v_entry->'markChange') <> 'boolean'
       or jsonb_typeof(v_entry->'accountId') <> 'string'
       or (v_entry ? 'openingBalance' and jsonb_typeof(v_entry->'openingBalance') <> 'number') then
      raise exception 'Invalid ledger entry in batch';
    end if;

    v_account_id := (v_entry->>'accountId')::uuid;
    if v_entry ? 'openingBalance' then
      v_opening_balance := (v_entry->>'openingBalance')::numeric;
      if v_opening_balance < 0 then
        raise exception 'Previous balance must be zero or more';
      end if;

      select a.opening_balance
      into v_old_opening
      from public.customer_period_accounts a
      join public.periods p on p.id = a.period_id
      where a.id = v_account_id and a.status = 'open' and p.status = 'open'
      for update of a;
      if not found then
        raise exception 'Account is not in the open period';
      end if;

      update public.customer_period_accounts
      set opening_balance = v_opening_balance
      where id = v_account_id and opening_balance is distinct from v_opening_balance
      returning opening_balance into v_new_opening;

      if found then
        insert into public.audit_logs (
          actor_user_id, action, entity_type, entity_id, before_json, after_json
        ) values (
          auth.uid(), 'ledger.opening_balance.update', 'customer_period_account', v_account_id::text,
          jsonb_build_object('opening_balance', v_old_opening),
          jsonb_build_object('opening_balance', v_new_opening)
        );
      end if;
    end if;

    perform public.save_ledger_entry(
      v_account_id,
      v_entry->'values',
      (v_entry->>'payment')::numeric,
      (v_entry->>'markChange')::boolean
    );

    v_delta := coalesce((v_entry->>'baldeAdjustment')::numeric, 0);
    if v_delta = 0 then
      v_saved := v_saved + 1;
      continue;
    end if;

    if array_position(v_preapplied_accounts, v_account_id) is null then
      perform public.apply_balde_adjustment(v_account_id, v_delta, 'open');
    end if;

    v_payment := (v_entry->>'payment')::numeric;
    if v_payment > 0 and array_position(v_preapplied_accounts, v_account_id) is null then
      select p.id into v_payment_id
      from public.payments p
      where p.account_id = v_account_id
        and p.recorded_by = auth.uid()
        and p.created_at = transaction_timestamp()
        and p.amount_received = v_payment
      order by p.id desc
      limit 1
      for update;
      if not found then
        raise exception 'Could not locate the saved payment for Balde adjustment recalculation';
      end if;

      select a.opening_balance + coalesce(sum(li.line_amount), 0)
      into v_due
      from public.customer_period_accounts a
      left join public.ledger_items li on li.account_id = a.id
      where a.id = v_account_id
      group by a.opening_balance;
      select coalesce(sum(p.amount_received), 0) into v_total_paid
      from public.payments p where p.account_id = v_account_id;
      v_previous_overpayment := greatest(v_total_paid - v_payment - v_due, 0);
      v_new_overpayment := greatest(v_total_paid - v_due, 0);
      v_incremental_overpayment := greatest(v_new_overpayment - v_previous_overpayment, 0);
      v_marked := (v_entry->>'markChange')::boolean and v_incremental_overpayment > 0;

      update public.payments
      set potential_overpayment = v_incremental_overpayment,
          change_marked = v_marked,
          change_amount = case when v_marked then v_incremental_overpayment else 0 end,
          unclassified_overpayment = case when v_marked then 0 else v_incremental_overpayment end,
          change_marked_by = case when v_marked then auth.uid() else null end,
          change_marked_at = case when v_marked then now() else null end
      where id = v_payment_id;
    end if;

    v_saved := v_saved + 1;
  end loop;

  return v_saved;
end;
$$;

revoke all on function public.save_ledger_entries(jsonb) from public, anon;
grant execute on function public.save_ledger_entries(jsonb) to authenticated;

do $$
begin
  if to_regprocedure('public.save_historical_ledger_entries_before_balde_adjustments(uuid,jsonb)') is null then
    execute 'alter function public.save_historical_ledger_entries(uuid,jsonb) rename to save_historical_ledger_entries_before_balde_adjustments';
  end if;
end;
$$;
revoke all on function public.save_historical_ledger_entries_before_balde_adjustments(uuid, jsonb) from public, anon, authenticated;

create or replace function public.save_historical_ledger_entries(
  p_period_id uuid,
  p_entries jsonb
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_entry jsonb;
  v_clean_entry jsonb;
  v_clean_entries jsonb := '[]'::jsonb;
  v_balde_id uuid;
  v_balde_price numeric;
  v_balde_active boolean;
  v_account_id uuid;
  v_base_quantity numeric;
  v_delta numeric;
  v_item_exists boolean;
  v_account_status text;
  v_period_status text;
  v_saved integer;
begin
  if not public.is_staff_plus() then
    raise exception 'forbidden';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) = 0 then
    raise exception 'Historical ledger entries must be a non-empty array';
  end if;
  perform p.id from public.periods p order by p.starts_at, p.id for update;
  select id, current_price, active into v_balde_id, v_balde_price, v_balde_active
  from public.products where code = 'balde';

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    if jsonb_typeof(v_entry) <> 'object'
       or (v_entry ? 'baldeAdjustment' and jsonb_typeof(v_entry->'baldeAdjustment') <> 'number') then
      raise exception 'Invalid historical ledger entry';
    end if;
    v_clean_entry := v_entry - 'baldeAdjustment';
    v_delta := coalesce((v_entry->>'baldeAdjustment')::numeric, 0);
    if v_delta <> 0 then
      if v_balde_id is null or jsonb_typeof(v_entry->'values') <> 'object'
         or jsonb_typeof(v_entry->'accountId') <> 'string'
         or not ((v_entry->'values') ? v_balde_id::text)
         or v_delta * 4 <> trunc(v_delta * 4) then
        raise exception 'Invalid historical Balde adjustment';
      end if;
      if jsonb_typeof(v_entry->'values'->v_balde_id::text) <> 'number' then
        raise exception 'Original Balde quantity must be numeric';
      end if;
      v_account_id := (v_entry->>'accountId')::uuid;
      v_base_quantity := (v_entry->'values'->>v_balde_id::text)::numeric;
      if v_base_quantity < 0 or v_base_quantity * 4 <> trunc(v_base_quantity * 4) then
        raise exception 'Original Balde quantity must be zero or more in 0.25 increments';
      end if;

      select a.status, p.status into v_account_status, v_period_status
      from public.customer_period_accounts a
      join public.periods p on p.id = a.period_id
      where a.id = v_account_id and a.period_id = p_period_id
      for update of a;
      if not found or v_account_status <> 'closed' or v_period_status <> 'closed' then
        raise exception 'Customer account is not in the selected closed period';
      end if;

      select exists (
        select 1 from public.ledger_items
        where account_id = v_account_id and product_id = v_balde_id
      ) into v_item_exists;
      if not v_item_exists then
        if not v_balde_active then
          raise exception 'Inactive products cannot be added to a historical ledger';
        end if;
        if v_balde_price is null then
          raise exception 'Balde has no saved price';
        end if;
        insert into public.ledger_items (
          account_id, product_id, pricing_mode_snapshot, quantity, balde_adjustment,
          unit_price_snapshot, manual_amount, line_amount, saved_by, saved_at
        ) values (
          v_account_id, v_balde_id, 'unit_price', v_base_quantity, 0,
          v_balde_price, null, round(v_base_quantity * v_balde_price, 2),
          auth.uid(), now()
        );
      end if;
      perform public.apply_balde_adjustment(v_account_id, v_delta, 'closed');
    end if;
    v_clean_entries := v_clean_entries || jsonb_build_array(v_clean_entry);
  end loop;

  v_saved := public.save_historical_ledger_entries_before_balde_adjustments(p_period_id, v_clean_entries);
  return v_saved;
end;
$$;

revoke all on function public.save_historical_ledger_entries(uuid, jsonb) from public, anon;
grant execute on function public.save_historical_ledger_entries(uuid, jsonb) to authenticated;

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
      sum(li.quantity + li.balde_adjustment) filter (where p.code = 'balde') as balde_quantity,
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

do $$
begin
  if to_regprocedure('public.restore_full_backup_before_balde_adjustments(jsonb,text)') is null then
    execute 'alter function public.restore_full_backup(jsonb,text) rename to restore_full_backup_before_balde_adjustments';
  end if;
end;
$$;
revoke all on function public.restore_full_backup_before_balde_adjustments(jsonb, text) from public, anon, authenticated;

create or replace function public.restore_full_backup(
  p_backup_data jsonb,
  p_exported_at text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
begin
  v_result := public.restore_full_backup_before_balde_adjustments(p_backup_data, p_exported_at);

  update public.ledger_items li
  set balde_adjustment = coalesce(x.balde_adjustment, 0)
  from jsonb_populate_recordset(null::public.ledger_items, p_backup_data->'ledger_items') as x
  where li.id = x.id;

  update public.customer_period_accounts a
  set closing_balance = greatest(
    a.opening_balance
      + coalesce((select sum(li.line_amount) from public.ledger_items li where li.account_id = a.id), 0)
      - coalesce((select sum(p.amount_received) from public.payments p where p.account_id = a.id), 0),
    0
  )
  where a.status = 'closed';

  return v_result;
end;
$$;

revoke all on function public.restore_full_backup(jsonb, text) from public, anon;
grant execute on function public.restore_full_backup(jsonb, text) to authenticated;

do $$
begin
  if to_regprocedure('public.restore_period_snapshot_before_balde_adjustments(uuid,text)') is null then
    execute 'alter function public.restore_period_snapshot(uuid,text) rename to restore_period_snapshot_before_balde_adjustments';
  end if;
end;
$$;
revoke all on function public.restore_period_snapshot_before_balde_adjustments(uuid, text) from public, anon, authenticated;

create or replace function public.restore_period_snapshot(
  p_snapshot_id uuid,
  p_new_label text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_snapshot jsonb;
  v_new_period_id uuid;
begin
  select snapshot_data into v_snapshot
  from public.period_snapshots
  where id = p_snapshot_id;
  if not found then
    raise exception 'Closed period snapshot not found';
  end if;

  v_new_period_id := public.restore_period_snapshot_before_balde_adjustments(p_snapshot_id, p_new_label);

  update public.ledger_items restored
  set balde_adjustment = coalesce(nullif(source_item->>'balde_adjustment', '')::numeric, 0)
  from jsonb_array_elements(v_snapshot->'ledger_items') as source_rows(source_item)
  join public.customer_period_accounts source_account
    on source_account.id::text = source_rows.source_item->>'account_id'
  join public.customer_period_accounts restored_account
    on restored_account.period_id = v_new_period_id
    and restored_account.customer_id = source_account.customer_id
  where restored.account_id = restored_account.id
    and restored.product_id::text = source_rows.source_item->>'product_id';

  return v_new_period_id;
end;
$$;

revoke all on function public.restore_period_snapshot(uuid, text) from public, anon;
grant execute on function public.restore_period_snapshot(uuid, text) to authenticated;
