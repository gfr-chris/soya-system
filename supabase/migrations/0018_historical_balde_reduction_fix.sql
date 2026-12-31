-- Allow reducing Balde orders in historical closed periods when the base
-- initial order quantity is raised in the same save as a negative adjustment.
do $$
begin
  if to_regprocedure('public.apply_balde_adjustment(uuid,numeric,text)') is null
     or to_regprocedure('public.save_historical_ledger_entries_before_balde_adjustments(uuid,jsonb)') is null then
    raise exception 'Apply migration 0013_balde_adjustment_tracking.sql before 0018.';
  end if;
end;
$$;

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
  v_existing_adjustment numeric;
  v_delta numeric;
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

      select li.balde_adjustment
      into v_existing_adjustment
      from public.ledger_items li
      where li.account_id = v_account_id and li.product_id = v_balde_id
      for update;

      if not found then
        if v_base_quantity + v_delta < 0 then
          raise exception 'Balde adjustment cannot make the total quantity negative';
        end if;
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
      else
        if v_base_quantity + v_existing_adjustment + v_delta < 0 then
          raise exception 'Balde adjustment cannot make the total quantity negative';
        end if;
        if v_base_quantity + v_existing_adjustment >= 0 then
          update public.ledger_items
          set quantity = v_base_quantity,
              saved_by = auth.uid(),
              saved_at = now()
          where account_id = v_account_id
            and product_id = v_balde_id
            and quantity is distinct from v_base_quantity;
        end if;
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

notify pgrst, 'reload schema';
