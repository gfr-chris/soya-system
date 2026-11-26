-- Restoring history never rewrites a closed period. It snapshots and closes
-- the current period, then recreates the selected snapshot as a new period.
create function public.restore_period_snapshot(
  p_snapshot_id uuid,
  p_new_label text
) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_current public.periods;
  v_source record;
  v_new_period uuid;
  v_account jsonb;
  v_ledger_item jsonb;
  v_payment jsonb;
  v_old_account_id uuid;
  v_new_account_id uuid;
  v_label text;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_new_label is null or length(trim(p_new_label)) = 0 or length(trim(p_new_label)) > 120 then
    raise exception 'Period label must be between 1 and 120 characters';
  end if;

  select ps.id, ps.period_id, ps.snapshot_data, p.label as source_label, p.status as source_status
  into v_source
  from public.period_snapshots ps
  join public.periods p on p.id = ps.period_id
  where ps.id = p_snapshot_id;
  if not found or v_source.source_status <> 'closed' then
    raise exception 'Closed period snapshot not found';
  end if;
  if jsonb_typeof(v_source.snapshot_data->'accounts') <> 'array'
     or jsonb_typeof(v_source.snapshot_data->'ledger_items') <> 'array'
     or jsonb_typeof(v_source.snapshot_data->'payments') <> 'array' then
    raise exception 'Snapshot is incomplete and cannot be restored';
  end if;

  select * into v_current
  from public.periods
  where status = 'open'
  for update;
  if not found then
    raise exception 'No open period to replace';
  end if;

  update public.customer_period_accounts a
  set status = 'closed',
      closing_balance = greatest(
        a.opening_balance
          + coalesce((select sum(l.line_amount) from public.ledger_items l where l.account_id = a.id), 0)
          - coalesce((select sum(p.amount_received) from public.payments p where p.account_id = a.id), 0),
        0
      )
  where a.period_id = v_current.id;

  insert into public.period_snapshots (period_id, snapshot_data, summary_totals, created_by)
  select v_current.id,
    jsonb_build_object(
      'accounts', coalesce((select jsonb_agg(to_jsonb(a)) from public.customer_period_accounts a where a.period_id = v_current.id), '[]'),
      'ledger_items', coalesce((select jsonb_agg(to_jsonb(l)) from public.ledger_items l join public.customer_period_accounts a on a.id = l.account_id where a.period_id = v_current.id), '[]'),
      'payments', coalesce((select jsonb_agg(to_jsonb(p)) from public.payments p join public.customer_period_accounts a on a.id = p.account_id where a.period_id = v_current.id), '[]')
    ),
    jsonb_build_object(
      'accounts', (select count(*) from public.customer_period_accounts a where a.period_id = v_current.id),
      'sales', coalesce((select sum(l.line_amount) from public.ledger_items l join public.customer_period_accounts a on a.id = l.account_id where a.period_id = v_current.id), 0),
      'payments', coalesce((select sum(p.amount_received) from public.payments p join public.customer_period_accounts a on a.id = p.account_id where a.period_id = v_current.id), 0),
      'outstanding', coalesce((select sum(a.closing_balance) from public.customer_period_accounts a where a.period_id = v_current.id), 0)
    ),
    v_uid;

  update public.periods
  set status = 'closed', ends_at = now(), closed_by = v_uid
  where id = v_current.id;

  v_label := trim(p_new_label);
  insert into public.periods (label, opened_by)
  values (v_label, v_uid)
  returning id into v_new_period;

  for v_account in select value from jsonb_array_elements(v_source.snapshot_data->'accounts')
  loop
    v_old_account_id := (v_account->>'id')::uuid;
    insert into public.customer_period_accounts (period_id, customer_id, opening_balance, status)
    values (v_new_period, (v_account->>'customer_id')::uuid, (v_account->>'opening_balance')::numeric, 'open')
    returning id into v_new_account_id;

    for v_ledger_item in
      select value
      from jsonb_array_elements(v_source.snapshot_data->'ledger_items')
      where value->>'account_id' = v_old_account_id::text
    loop
      insert into public.ledger_items (
        account_id, product_id, pricing_mode_snapshot, quantity, unit_price_snapshot,
        manual_amount, line_amount, saved_by, saved_at
      ) values (
        v_new_account_id,
        (v_ledger_item->>'product_id')::uuid,
        (v_ledger_item->>'pricing_mode_snapshot')::public.pricing_mode,
        nullif(v_ledger_item->>'quantity', '')::numeric,
        nullif(v_ledger_item->>'unit_price_snapshot', '')::numeric,
        nullif(v_ledger_item->>'manual_amount', '')::numeric,
        (v_ledger_item->>'line_amount')::numeric,
        (v_ledger_item->>'saved_by')::uuid,
        coalesce((v_ledger_item->>'saved_at')::timestamptz, now())
      );
    end loop;

    for v_payment in
      select value
      from jsonb_array_elements(v_source.snapshot_data->'payments')
      where value->>'account_id' = v_old_account_id::text
    loop
      insert into public.payments (
        account_id, amount_received, potential_overpayment, change_marked, change_amount,
        unclassified_overpayment, payment_date, note, recorded_by, change_marked_by,
        change_marked_at, created_at
      ) values (
        v_new_account_id,
        (v_payment->>'amount_received')::numeric,
        (v_payment->>'potential_overpayment')::numeric,
        (v_payment->>'change_marked')::boolean,
        (v_payment->>'change_amount')::numeric,
        (v_payment->>'unclassified_overpayment')::numeric,
        coalesce((v_payment->>'payment_date')::timestamptz, now()),
        v_payment->>'note',
        (v_payment->>'recorded_by')::uuid,
        nullif(v_payment->>'change_marked_by', '')::uuid,
        nullif(v_payment->>'change_marked_at', '')::timestamptz,
        coalesce((v_payment->>'created_at')::timestamptz, now())
      );
    end loop;
  end loop;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json)
  values (
    v_uid,
    'period.restore',
    'period_snapshot',
    p_snapshot_id::text,
    jsonb_build_object('replaced_period', v_current.id, 'replaced_label', v_current.label),
    jsonb_build_object('source_period', v_source.period_id, 'source_label', v_source.source_label, 'new_period', v_new_period, 'new_label', v_label)
  );
  return v_new_period;
end;
$$;

revoke all on function public.restore_period_snapshot(uuid, text) from public, anon;
grant execute on function public.restore_period_snapshot(uuid, text) to authenticated;
