create function public.append_period_snapshot(p_period_id uuid, p_created_by uuid) returns void
language plpgsql
security definer
set search_path = public
as $$
begin
  insert into public.period_snapshots (period_id, snapshot_data, summary_totals, created_by)
  values (
    p_period_id,
    jsonb_build_object(
        'accounts', coalesce((
          select jsonb_agg(to_jsonb(a) order by a.customer_id)
          from public.customer_period_accounts a where a.period_id = p_period_id
        ), '[]'::jsonb),
        'ledger_items', coalesce((
          select jsonb_agg(to_jsonb(l) order by l.account_id, l.product_id)
          from public.ledger_items l
          join public.customer_period_accounts a on a.id = l.account_id
          where a.period_id = p_period_id
        ), '[]'::jsonb),
        'payments', coalesce((
          select jsonb_agg(to_jsonb(p) order by p.payment_date, p.id)
          from public.payments p
          join public.customer_period_accounts a on a.id = p.account_id
          where a.period_id = p_period_id
        ), '[]'::jsonb)
      ),
      jsonb_build_object(
        'accounts', (select count(*) from public.customer_period_accounts a where a.period_id = p_period_id),
        'sales', coalesce((
          select sum(l.line_amount)
          from public.ledger_items l
          join public.customer_period_accounts a on a.id = l.account_id
          where a.period_id = p_period_id
        ), 0),
        'payments', coalesce((
          select sum(p.amount_received)
          from public.payments p
          join public.customer_period_accounts a on a.id = p.account_id
          where a.period_id = p_period_id
        ), 0),
        'outstanding', coalesce((
          select sum(a.closing_balance)
          from public.customer_period_accounts a where a.period_id = p_period_id
        ), 0)
      ),
    p_created_by
  );
end;
$$;

revoke all on function public.append_period_snapshot(uuid, uuid) from public, anon, authenticated;

create function public.save_historical_ledger_entries(
  p_period_id uuid,
  p_entries jsonb
) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_period public.periods;
  v_next_period public.periods;
  v_entry jsonb;
  v_account public.customer_period_accounts;
  v_product_id uuid;
  v_item_entry record;
  v_product_code text;
  v_product_active boolean;
  v_product_mode public.pricing_mode;
  v_product_price numeric;
  v_item_mode public.pricing_mode;
  v_item_price numeric;
  v_value numeric;
  v_line_amount numeric;
  v_has_item boolean;
  v_payment_total numeric;
  v_due numeric;
  v_overpayment numeric;
  v_marked boolean;
  v_before jsonb;
  v_after jsonb;
  v_before_carry jsonb;
  v_after_carry jsonb;
  v_changed_customers uuid[];
  v_previous_period_id uuid;
  v_saved integer := 0;
begin
  if not public.is_staff_plus() then
    raise exception 'forbidden';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'Historical ledger entries must be a non-empty array';
  end if;
  if jsonb_array_length(p_entries) = 0 then
    raise exception 'Historical ledger entries must be a non-empty array';
  end if;

  perform p.id from public.periods p order by p.starts_at, p.id for update;
  select * into v_period from public.periods where id = p_period_id;
  if not found or v_period.status <> 'closed' then
    raise exception 'Historical period not found or is not closed';
  end if;

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    if jsonb_typeof(v_entry) <> 'object'
       or not (v_entry ?& array['accountId', 'values', 'markChange'])
       or (v_entry - array['accountId', 'values', 'markChange', 'openingBalance', 'paymentTotal']) <> '{}'::jsonb
       or jsonb_typeof(v_entry->'accountId') is distinct from 'string'
       or jsonb_typeof(v_entry->'values') is distinct from 'object'
       or jsonb_typeof(v_entry->'markChange') is distinct from 'boolean'
       or (v_entry ? 'openingBalance' and jsonb_typeof(v_entry->'openingBalance') is distinct from 'number')
       or (v_entry ? 'paymentTotal' and jsonb_typeof(v_entry->'paymentTotal') is distinct from 'number') then
      raise exception 'Invalid historical ledger entry';
    end if;

    select * into v_account
    from public.customer_period_accounts
    where id = (v_entry->>'accountId')::uuid and period_id = p_period_id and status = 'closed'
    for update;
    if not found then
      raise exception 'Customer account is not in the selected closed period';
    end if;

    select jsonb_build_object(
      'account', to_jsonb(a),
      'items', coalesce((
        select jsonb_agg(to_jsonb(l) order by l.product_id)
        from public.ledger_items l where l.account_id = a.id
      ), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(to_jsonb(p) order by p.payment_date, p.id)
        from public.payments p where p.account_id = a.id
      ), '[]'::jsonb)
    ) into v_before
    from public.customer_period_accounts a where a.id = v_account.id;

    if v_entry ? 'openingBalance' then
      if (v_entry->>'openingBalance')::numeric < 0 then
        raise exception 'Previous balance must be zero or more';
      end if;
      update public.customer_period_accounts
      set opening_balance = (v_entry->>'openingBalance')::numeric
      where id = v_account.id;
    end if;

    for v_item_entry in
      select key, value from jsonb_each(v_entry->'values')
    loop
      if jsonb_typeof(v_item_entry.value) is distinct from 'number' then
        raise exception 'Historical ledger values must be numeric';
      end if;
      v_product_id := v_item_entry.key::uuid;
      v_value := v_item_entry.value::text::numeric;
      select code, active, pricing_mode, current_price
      into v_product_code, v_product_active, v_product_mode, v_product_price
      from public.products where id = v_product_id;
      if not found then
        raise exception 'Product % is unavailable', v_product_id;
      end if;
      if v_value < 0 then
        raise exception '% value must be zero or more', v_product_code;
      end if;
      if v_product_code = 'balde' and v_value * 4 <> trunc(v_value * 4) then
        raise exception 'Balde must use 0.25 increments';
      end if;

      select pricing_mode_snapshot, unit_price_snapshot
      into v_item_mode, v_item_price
      from public.ledger_items
      where account_id = v_account.id and product_id = v_product_id;
      v_has_item := found;
      if not v_has_item then
        if not v_product_active then
          raise exception 'Inactive products cannot be added to a historical ledger';
        end if;
        v_item_mode := v_product_mode;
      end if;

      if v_item_mode = 'manual_amount' then
        v_item_price := null;
        v_line_amount := v_value;
      else
        if not v_has_item then
          v_item_price := v_product_price;
        end if;
        if v_item_price is null then
          raise exception 'Product % has no saved price', v_product_code;
        end if;
        v_line_amount := round(v_value * v_item_price, 2);
      end if;

      insert into public.ledger_items (
        account_id, product_id, pricing_mode_snapshot, quantity, unit_price_snapshot,
        manual_amount, line_amount, saved_by, saved_at
      ) values (
        v_account.id, v_product_id, v_item_mode,
        case when v_item_mode = 'manual_amount' then null else v_value end,
        v_item_price,
        case when v_item_mode = 'manual_amount' then v_value else null end,
        v_line_amount, auth.uid(), now()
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

    if v_entry ? 'paymentTotal' then
      v_payment_total := (v_entry->>'paymentTotal')::numeric;
      if v_payment_total < 0 then
        raise exception 'Payment total must be zero or more';
      end if;
      v_marked := (v_entry->>'markChange')::boolean;
      select a.opening_balance + coalesce(sum(l.line_amount), 0)
      into v_due
      from public.customer_period_accounts a
      left join public.ledger_items l on l.account_id = a.id
      where a.id = v_account.id
      group by a.opening_balance;
      v_overpayment := greatest(v_payment_total - v_due, 0);

      delete from public.payments where account_id = v_account.id;
      if v_payment_total > 0 then
        insert into public.payments (
          account_id, amount_received, potential_overpayment, change_marked,
          change_amount, unclassified_overpayment, payment_date, note, recorded_by,
          change_marked_by, change_marked_at
        ) values (
          v_account.id, v_payment_total, v_overpayment, v_marked and v_overpayment > 0,
          case when v_marked then v_overpayment else 0 end,
          case when v_marked then 0 else v_overpayment end,
          v_period.starts_at, 'Historical payment total correction', auth.uid(),
          case when v_marked and v_overpayment > 0 then auth.uid() else null end,
          case when v_marked and v_overpayment > 0 then now() else null end
        );
      end if;
    end if;

    update public.customer_period_accounts a
    set closing_balance = greatest(
      a.opening_balance
        + coalesce((select sum(l.line_amount) from public.ledger_items l where l.account_id = a.id), 0)
        - coalesce((select sum(p.amount_received) from public.payments p where p.account_id = a.id), 0),
      0
    )
    where a.id = v_account.id;

    select jsonb_build_object(
      'account', to_jsonb(a),
      'items', coalesce((
        select jsonb_agg(to_jsonb(l) order by l.product_id)
        from public.ledger_items l where l.account_id = a.id
      ), '[]'::jsonb),
      'payments', coalesce((
        select jsonb_agg(to_jsonb(p) order by p.payment_date, p.id)
        from public.payments p where p.account_id = a.id
      ), '[]'::jsonb)
    ) into v_after
    from public.customer_period_accounts a where a.id = v_account.id;

    insert into public.audit_logs (
      actor_user_id, action, entity_type, entity_id, before_json, after_json
    ) values (
      auth.uid(), 'ledger.historical_edit', 'customer_period_account', v_account.id::text,
      v_before, v_after
    );
    v_saved := v_saved + 1;
  end loop;

  update public.customer_period_accounts a
  set closing_balance = greatest(
    a.opening_balance
      + coalesce((select sum(l.line_amount) from public.ledger_items l where l.account_id = a.id), 0)
      - coalesce((select sum(p.amount_received) from public.payments p where p.account_id = a.id), 0),
    0
  )
  where a.period_id = p_period_id;
  perform public.append_period_snapshot(p_period_id, auth.uid());

  v_previous_period_id := p_period_id;
  for v_next_period in
    select p.* from public.periods p
    where p.starts_at > v_period.starts_at
      or (p.starts_at = v_period.starts_at and p.id > v_period.id)
    order by p.starts_at, p.id
  loop
    select coalesce(array_agg(previous.customer_id order by previous.customer_id), array[]::uuid[])
    into v_changed_customers
    from public.customer_period_accounts previous
    left join public.customer_period_accounts next_account
      on next_account.period_id = v_next_period.id
      and next_account.customer_id = previous.customer_id
    where previous.period_id = v_previous_period_id
      and (
        (next_account.id is null and previous.closing_balance > 0)
        or (next_account.id is not null and next_account.opening_balance is distinct from previous.closing_balance)
      );

    if cardinality(v_changed_customers) > 0 then
      select coalesce(jsonb_agg(jsonb_build_object(
        'customer_id', previous.customer_id,
        'account_id', next_account.id,
        'opening_balance', next_account.opening_balance
      ) order by previous.customer_id), '[]'::jsonb)
      into v_before_carry
      from public.customer_period_accounts previous
      left join public.customer_period_accounts next_account
        on next_account.period_id = v_next_period.id
        and next_account.customer_id = previous.customer_id
      where previous.period_id = v_previous_period_id
        and previous.customer_id = any(v_changed_customers);

      insert into public.customer_period_accounts (period_id, customer_id, opening_balance, status)
      select v_next_period.id, previous.customer_id, previous.closing_balance, v_next_period.status
      from public.customer_period_accounts previous
      where previous.period_id = v_previous_period_id
        and previous.closing_balance > 0
        and not exists (
          select 1 from public.customer_period_accounts existing
          where existing.period_id = v_next_period.id
            and existing.customer_id = previous.customer_id
        )
      on conflict (period_id, customer_id) do nothing;

      update public.customer_period_accounts next_account
      set opening_balance = previous.closing_balance
      from public.customer_period_accounts previous
      where next_account.period_id = v_next_period.id
        and previous.period_id = v_previous_period_id
        and next_account.customer_id = previous.customer_id
        and next_account.opening_balance is distinct from previous.closing_balance;

      select coalesce(jsonb_agg(jsonb_build_object(
        'customer_id', a.customer_id,
        'account_id', a.id,
        'opening_balance', a.opening_balance
      ) order by a.customer_id), '[]'::jsonb)
      into v_after_carry
      from public.customer_period_accounts a
      where a.period_id = v_next_period.id
        and a.customer_id = any(v_changed_customers);

      insert into public.audit_logs (
        actor_user_id, action, entity_type, entity_id, before_json, after_json
      ) values (
        auth.uid(), 'ledger.balance_propagation', 'period', v_next_period.id::text,
        jsonb_build_object('accounts', v_before_carry),
        jsonb_build_object('accounts', v_after_carry)
      );

      if v_next_period.status = 'closed' then
        update public.customer_period_accounts a
        set closing_balance = greatest(
          a.opening_balance
            + coalesce((select sum(l.line_amount) from public.ledger_items l where l.account_id = a.id), 0)
            - coalesce((select sum(p.amount_received) from public.payments p where p.account_id = a.id), 0),
          0
        )
        where a.period_id = v_next_period.id;
        perform public.append_period_snapshot(v_next_period.id, auth.uid());
      end if;
    end if;

    v_previous_period_id := v_next_period.id;
  end loop;

  return v_saved;
end;
$$;

revoke all on function public.save_historical_ledger_entries(uuid, jsonb) from public, anon;
grant execute on function public.save_historical_ledger_entries(uuid, jsonb) to authenticated;
