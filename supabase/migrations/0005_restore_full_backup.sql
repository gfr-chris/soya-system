-- Immutable history is bypassed only inside the owner-only, atomic restore RPC.
create or replace function public.block_mutation() returns trigger
language plpgsql
as $$
begin
  if current_setting('soya.allow_immutable_restore', true) = 'on' then
    if tg_op = 'DELETE' then return old; end if;
    return new;
  end if;
  raise exception '% rows are immutable', tg_table_name;
end;
$$;

create function public.restore_full_backup(
  p_backup_data jsonb,
  p_exported_at text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_table text;
  v_required text[] := array[
    'profiles', 'customers', 'products', 'periods', 'customer_period_accounts',
    'ledger_items', 'payments', 'inventory_movements', 'period_snapshots',
    'app_settings', 'audit_logs'
  ];
  v_sequence text;
begin
  if coalesce(public.app_role() <> 'owner', true) then
    raise exception 'Only the Owner can restore a full backup';
  end if;
  if p_backup_data is null or jsonb_typeof(p_backup_data) <> 'object' then
    raise exception 'Backup data must be an object';
  end if;
  if not (p_backup_data ?& v_required) then
    raise exception 'Backup is missing required data sections';
  end if;
  foreach v_table in array v_required loop
    if jsonb_typeof(p_backup_data->v_table) <> 'array' then
      raise exception 'Backup section % must be an array', v_table;
    end if;
  end loop;
  if not exists (
    select 1
    from jsonb_populate_recordset(null::public.profiles, p_backup_data->'profiles') as x
    where x.user_id = auth.uid() and x.role = 'owner' and x.is_active
  ) then
    raise exception 'Backup must retain the current active Owner profile';
  end if;

  perform set_config('soya.allow_immutable_restore', 'on', true);

  delete from public.audit_logs;
  delete from public.period_snapshots;
  delete from public.payments;
  delete from public.ledger_items;
  delete from public.customer_period_accounts;
  delete from public.inventory_movements;
  delete from public.periods;
  delete from public.customers;
  delete from public.products;
  delete from public.app_settings;
  delete from public.profiles;

  insert into public.profiles (user_id, display_name, role, is_active, created_at)
  select x.user_id, x.display_name, x.role, x.is_active, x.created_at
  from jsonb_populate_recordset(null::public.profiles, p_backup_data->'profiles') as x;

  insert into public.customers (id, display_name, contact_optional, status, created_at, updated_at, archived_at, archived_by)
  select x.id, x.display_name, x.contact_optional, x.status, x.created_at, x.updated_at, x.archived_at, x.archived_by
  from jsonb_populate_recordset(null::public.customers, p_backup_data->'customers') as x;

  insert into public.products (id, code, name, unit, pricing_mode, current_price, reorder_threshold, stock_tracked, active, sort_order)
  select x.id, x.code, x.name, x.unit, x.pricing_mode, x.current_price, x.reorder_threshold, x.stock_tracked, x.active, x.sort_order
  from jsonb_populate_recordset(null::public.products, p_backup_data->'products') as x;

  insert into public.periods (id, label, status, starts_at, ends_at, opened_by, closed_by, created_at)
  select x.id, x.label, x.status, x.starts_at, x.ends_at, x.opened_by, x.closed_by, x.created_at
  from jsonb_populate_recordset(null::public.periods, p_backup_data->'periods') as x;

  insert into public.customer_period_accounts (id, period_id, customer_id, opening_balance, closing_balance, status)
  select x.id, x.period_id, x.customer_id, x.opening_balance, x.closing_balance, x.status
  from jsonb_populate_recordset(null::public.customer_period_accounts, p_backup_data->'customer_period_accounts') as x;

  insert into public.ledger_items (id, account_id, product_id, pricing_mode_snapshot, quantity, unit_price_snapshot, manual_amount, line_amount, saved_by, saved_at)
  select x.id, x.account_id, x.product_id, x.pricing_mode_snapshot, x.quantity, x.unit_price_snapshot, x.manual_amount, x.line_amount, x.saved_by, x.saved_at
  from jsonb_populate_recordset(null::public.ledger_items, p_backup_data->'ledger_items') as x;

  insert into public.payments (id, account_id, amount_received, potential_overpayment, change_marked, change_amount, unclassified_overpayment, payment_date, note, recorded_by, change_marked_by, change_marked_at, created_at)
  select x.id, x.account_id, x.amount_received, x.potential_overpayment, x.change_marked, x.change_amount, x.unclassified_overpayment, x.payment_date, x.note, x.recorded_by, x.change_marked_by, x.change_marked_at, x.created_at
  from jsonb_populate_recordset(null::public.payments, p_backup_data->'payments') as x;

  insert into public.inventory_movements (id, product_id, period_id, movement_type, quantity_delta, note, recorded_by, created_at)
  select x.id, x.product_id, x.period_id, x.movement_type, x.quantity_delta, x.note, x.recorded_by, x.created_at
  from jsonb_populate_recordset(null::public.inventory_movements, p_backup_data->'inventory_movements') as x;

  insert into public.period_snapshots (id, period_id, snapshot_data, summary_totals, created_by, created_at)
  select x.id, x.period_id, x.snapshot_data, x.summary_totals, x.created_by, x.created_at
  from jsonb_populate_recordset(null::public.period_snapshots, p_backup_data->'period_snapshots') as x;

  insert into public.app_settings (key, value_json, updated_by, updated_at)
  select x.key, x.value_json, x.updated_by, x.updated_at
  from jsonb_populate_recordset(null::public.app_settings, p_backup_data->'app_settings') as x;

  insert into public.audit_logs (id, actor_user_id, action, entity_type, entity_id, before_json, after_json, created_at)
  overriding system value
  select x.id, x.actor_user_id, x.action, x.entity_type, x.entity_id, x.before_json, x.after_json, x.created_at
  from jsonb_populate_recordset(null::public.audit_logs, p_backup_data->'audit_logs') as x;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, after_json)
  values (
    auth.uid(), 'backup.restore', 'backup', p_exported_at,
    jsonb_build_object('restored_at', now(), 'record_counts', jsonb_build_object(
      'profiles', jsonb_array_length(p_backup_data->'profiles'),
      'customers', jsonb_array_length(p_backup_data->'customers'),
      'products', jsonb_array_length(p_backup_data->'products'),
      'periods', jsonb_array_length(p_backup_data->'periods'),
      'customer_period_accounts', jsonb_array_length(p_backup_data->'customer_period_accounts'),
      'ledger_items', jsonb_array_length(p_backup_data->'ledger_items'),
      'payments', jsonb_array_length(p_backup_data->'payments'),
      'inventory_movements', jsonb_array_length(p_backup_data->'inventory_movements'),
      'period_snapshots', jsonb_array_length(p_backup_data->'period_snapshots'),
      'app_settings', jsonb_array_length(p_backup_data->'app_settings'),
      'audit_logs', jsonb_array_length(p_backup_data->'audit_logs') + 1
    ))
  );

  v_sequence := pg_get_serial_sequence('public.audit_logs', 'id');
  if v_sequence is not null then
    perform setval(v_sequence::regclass, coalesce((select max(id) from public.audit_logs), 1),
                   exists (select 1 from public.audit_logs));
  end if;

  return jsonb_build_object(
    'profiles', (select count(*) from public.profiles),
    'customers', (select count(*) from public.customers),
    'products', (select count(*) from public.products),
    'periods', (select count(*) from public.periods),
    'customer_period_accounts', (select count(*) from public.customer_period_accounts),
    'ledger_items', (select count(*) from public.ledger_items),
    'payments', (select count(*) from public.payments),
    'inventory_movements', (select count(*) from public.inventory_movements),
    'period_snapshots', (select count(*) from public.period_snapshots),
    'app_settings', (select count(*) from public.app_settings),
    'audit_logs', (select count(*) from public.audit_logs)
  );
end;
$$;

revoke all on function public.restore_full_backup(jsonb, text) from public, anon;
grant execute on function public.restore_full_backup(jsonb, text) to authenticated;
