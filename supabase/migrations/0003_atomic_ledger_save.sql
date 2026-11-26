-- Explicit ledger saves commit item changes, optional payment, and the audit
-- event together. Prices are read from the database, never trusted from UI.
create function public.save_ledger_entry(
  p_account_id uuid,
  p_values jsonb,
  p_payment numeric,
  p_mark_change boolean
) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_account public.customer_period_accounts;
  v_item record;
  v_value numeric;
  v_price numeric;
  v_amount numeric;
  v_manual boolean;
  v_existing_price numeric;
  v_existing boolean;
  v_charges numeric;
  v_paid numeric;
  v_due numeric;
  v_previous_overpayment numeric;
  v_new_overpayment numeric;
  v_incremental_overpayment numeric;
  v_change_marked boolean;
begin
  if not public.is_staff_plus() then
    raise exception 'forbidden';
  end if;
  if p_payment is null or p_payment < 0 then
    raise exception 'Payment must be zero or more';
  end if;
  if p_values is null or jsonb_typeof(p_values) <> 'object' then
    raise exception 'Ledger values must be an object';
  end if;

  select * into v_account
  from public.customer_period_accounts
  where id = p_account_id
  for update;
  if not found or v_account.status <> 'open' then
    raise exception 'Account is not in the open period';
  end if;

  if exists (
    select 1
    from jsonb_each(p_values) as entry
    where not exists (
      select 1 from public.products p
      where p.id = entry.key::uuid and p.active
    )
  ) then
    raise exception 'One or more products are unavailable';
  end if;

  for v_item in
    select p.id, p.code, p.pricing_mode, p.current_price, entry.key, entry.value
    from jsonb_each(p_values) as entry
    join public.products p on p.id = entry.key::uuid and p.active
  loop
    if jsonb_typeof(v_item.value) <> 'number' then
      raise exception 'Ledger value must be numeric';
    end if;
    v_value := v_item.value::text::numeric;
    if v_value < 0 then
      raise exception '% value must be zero or more', v_item.code;
    end if;
    if v_item.code = 'balde' and v_value * 4 <> trunc(v_value * 4) then
      raise exception 'Balde must use 0.25 increments';
    end if;

    v_manual := v_item.pricing_mode = 'manual_amount';
    select unit_price_snapshot into v_existing_price
    from public.ledger_items
    where account_id = p_account_id
      and product_id = v_item.id
      and pricing_mode_snapshot = v_item.pricing_mode;
    v_existing := found;
    v_price := case
      when v_manual then null
      when v_existing then v_existing_price
      else v_item.current_price
    end;
    if not v_manual and v_price is null then
      raise exception 'Product % has no saved price', v_item.code;
    end if;
    v_amount := case when v_manual then v_value else round(v_value * v_price, 2) end;

    insert into public.ledger_items (
      account_id, product_id, pricing_mode_snapshot, quantity,
      unit_price_snapshot, manual_amount, line_amount, saved_by, saved_at
    ) values (
      p_account_id, v_item.id, v_item.pricing_mode,
      case when v_manual then null else v_value end,
      v_price, case when v_manual then v_value else null end,
      v_amount, v_uid, now()
    )
    on conflict (account_id, product_id) do update set
      pricing_mode_snapshot = excluded.pricing_mode_snapshot,
      quantity = excluded.quantity,
      unit_price_snapshot = excluded.unit_price_snapshot,
      manual_amount = excluded.manual_amount,
      line_amount = excluded.line_amount,
      saved_by = excluded.saved_by,
      saved_at = excluded.saved_at;
  end loop;

  select coalesce(sum(line_amount), 0) into v_charges
  from public.ledger_items where account_id = p_account_id;
  select coalesce(sum(amount_received), 0) into v_paid
  from public.payments where account_id = p_account_id;
  v_due := v_account.opening_balance + v_charges;
  v_previous_overpayment := greatest(v_paid - v_due, 0);
  v_new_overpayment := greatest(v_paid + p_payment - v_due, 0);
  v_incremental_overpayment := greatest(v_new_overpayment - v_previous_overpayment, 0);
  v_change_marked := coalesce(p_mark_change, false) and v_incremental_overpayment > 0;

  if p_payment > 0 then
    insert into public.payments (
      account_id, amount_received, potential_overpayment, change_marked,
      change_amount, unclassified_overpayment, recorded_by,
      change_marked_by, change_marked_at
    ) values (
      p_account_id, p_payment, v_incremental_overpayment, v_change_marked,
      case when v_change_marked then v_incremental_overpayment else 0 end,
      case when v_change_marked then 0 else v_incremental_overpayment end,
      v_uid, case when v_change_marked then v_uid else null end,
      case when v_change_marked then now() else null end
    );
  end if;

  insert into public.audit_logs (
    actor_user_id, action, entity_type, entity_id, after_json
  ) values (
    v_uid, 'ledger.save', 'customer_period_account', p_account_id::text,
    jsonb_build_object('values', p_values, 'payment', p_payment, 'markedAsChange', v_change_marked)
  );
end;
$$;

revoke all on function public.save_ledger_entry(uuid, jsonb, numeric, boolean) from public, anon;
grant execute on function public.save_ledger_entry(uuid, jsonb, numeric, boolean) to authenticated;

create function public.create_customer(p_name text) returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_customer_id uuid;
  v_period_id uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_name is null or length(trim(p_name)) = 0 or length(trim(p_name)) > 120 then
    raise exception 'Customer name must be between 1 and 120 characters';
  end if;

  select id into v_period_id from public.periods where status = 'open' for update;
  if not found then
    raise exception 'No open period';
  end if;

  insert into public.customers (display_name)
  values (trim(p_name))
  returning id into v_customer_id;

  insert into public.customer_period_accounts (period_id, customer_id)
  values (v_period_id, v_customer_id);

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, after_json)
  values (v_uid, 'customer.create', 'customer', v_customer_id::text, jsonb_build_object('display_name', trim(p_name)));
  return v_customer_id;
end;
$$;

create function public.set_customer_status(p_customer_id uuid, p_status text) returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_before jsonb;
  v_after jsonb;
  v_period_id uuid;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_status is null or p_status not in ('active', 'archived') then
    raise exception 'Invalid customer status';
  end if;

  select to_jsonb(c) into v_before
  from public.customers c where c.id = p_customer_id for update;
  if not found then
    raise exception 'Customer not found';
  end if;

  update public.customers
  set status = p_status,
      updated_at = now(),
      archived_at = case when p_status = 'archived' then now() else null end,
      archived_by = case when p_status = 'archived' then v_uid else null end
  where id = p_customer_id
  returning to_jsonb(customers) into v_after;

  if p_status = 'active' then
    select id into v_period_id from public.periods where status = 'open';
    if found then
      insert into public.customer_period_accounts (period_id, customer_id)
      values (v_period_id, p_customer_id)
      on conflict (period_id, customer_id) do nothing;
    end if;
  end if;

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json)
  values (
    v_uid,
    case when p_status = 'archived' then 'customer.archive' else 'customer.restore' end,
    'customer', p_customer_id::text, v_before, v_after
  );
end;
$$;

revoke all on function public.create_customer(text) from public, anon;
revoke all on function public.set_customer_status(uuid, text) from public, anon;
grant execute on function public.create_customer(text) to authenticated;
grant execute on function public.set_customer_status(uuid, text) to authenticated;
