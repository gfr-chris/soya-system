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
  v_saved integer := 0;
begin
  if not public.is_staff_plus() then
    raise exception 'forbidden';
  end if;
  if p_entries is null or jsonb_typeof(p_entries) <> 'array' then
    raise exception 'Ledger entries must be a non-empty array';
  end if;
  if jsonb_array_length(p_entries) = 0 then
    raise exception 'Ledger entries must be a non-empty array';
  end if;

  for v_entry in select value from jsonb_array_elements(p_entries)
  loop
    if jsonb_typeof(v_entry) <> 'object'
       or not (v_entry ?& array['accountId', 'values', 'payment', 'markChange'])
       or (v_entry - array['accountId', 'values', 'payment', 'markChange', 'openingBalance']) <> '{}'::jsonb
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

    v_saved := v_saved + 1;
  end loop;

  return v_saved;
end;
$$;

revoke all on function public.save_ledger_entries(jsonb) from public, anon;
grant execute on function public.save_ledger_entries(jsonb) to authenticated;
