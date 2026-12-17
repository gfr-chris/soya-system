-- A catalog price change recalculates saved line items in the open period.
-- Closed periods keep their original price snapshots.
create or replace function public.save_product_settings(p_changes jsonb) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_change jsonb;
  v_product public.products;
  v_product_id uuid;
  v_price numeric;
  v_old_price numeric;
  v_threshold numeric;
  v_period_id uuid;
  v_item_ids uuid[];
  v_item_before jsonb;
  v_item_after jsonb;
  v_repriced_before jsonb := '[]'::jsonb;
  v_repriced_after jsonb := '[]'::jsonb;
  v_before jsonb := '[]'::jsonb;
  v_after jsonb := '[]'::jsonb;
  v_count integer := 0;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_changes is null or jsonb_typeof(p_changes) <> 'array' then
    raise exception 'Product settings must be an array';
  end if;

  -- Lock the open period so a concurrent close cannot snapshot half-repriced lines.
  select id into v_period_id
  from public.periods
  where status = 'open'
  for update;

  for v_change in select value from jsonb_array_elements(p_changes)
  loop
    v_item_ids := array[]::uuid[];
    if jsonb_typeof(v_change) <> 'object'
       or not (v_change ? 'id')
       or (v_change - array['id', 'current_price', 'reorder_threshold']) <> '{}'::jsonb
       or not (v_change ? 'current_price' or v_change ? 'reorder_threshold')
       or jsonb_typeof(v_change->'id') <> 'string' then
      raise exception 'Invalid product settings change';
    end if;

    v_product_id := (v_change->>'id')::uuid;
    select * into v_product
    from public.products
    where id = v_product_id
    for update;
    if not found then
      raise exception 'Product not found';
    end if;
    v_old_price := v_product.current_price;

    v_price := null;
    v_threshold := null;
    if v_change ? 'current_price' then
      if jsonb_typeof(v_change->'current_price') <> 'number' or v_product.pricing_mode <> 'unit_price' then
        raise exception 'Invalid price for product %', v_product.code;
      end if;
      v_price := round((v_change->>'current_price')::numeric, 2);
      if v_price < 0 then
        raise exception 'Price must be zero or more';
      end if;
    end if;
    if v_change ? 'reorder_threshold' then
      if jsonb_typeof(v_change->'reorder_threshold') <> 'number' or not v_product.stock_tracked then
        raise exception 'Invalid threshold for product %', v_product.code;
      end if;
      v_threshold := (v_change->>'reorder_threshold')::numeric;
      if v_threshold < 0 then
        raise exception 'Threshold must be zero or more';
      end if;
    end if;

    v_before := v_before || jsonb_build_array(to_jsonb(v_product));

    if v_change ? 'current_price'
       and v_price is distinct from v_old_price
       and v_period_id is not null then
      select coalesce(array_agg(li.id order by li.id), array[]::uuid[])
      into v_item_ids
      from public.ledger_items li
      join public.customer_period_accounts a on a.id = li.account_id
      where a.period_id = v_period_id
        and a.status = 'open'
        and li.product_id = v_product_id
        and li.pricing_mode_snapshot = 'unit_price'
        and li.unit_price_snapshot is distinct from v_price;

      if cardinality(v_item_ids) > 0 then
        select coalesce(jsonb_agg(to_jsonb(li) order by li.id), '[]'::jsonb)
        into v_item_before
        from public.ledger_items li
        where li.id = any(v_item_ids);
        v_repriced_before := v_repriced_before || v_item_before;
      end if;
    end if;

    update public.products
    set current_price = case when v_change ? 'current_price' then v_price else current_price end,
        reorder_threshold = case when v_change ? 'reorder_threshold' then v_threshold else reorder_threshold end
    where id = v_product_id;
    select * into v_product from public.products where id = v_product_id;

    if v_change ? 'current_price'
       and v_price is distinct from v_old_price
       and cardinality(v_item_ids) > 0 then
      update public.ledger_items li
      set unit_price_snapshot = v_product.current_price,
          line_amount = case
            when v_product.code = 'balde'
              then round((li.quantity + li.balde_adjustment) * v_product.current_price, 2)
            else round(li.quantity * v_product.current_price, 2)
          end,
          saved_by = v_uid,
          saved_at = now()
      where li.id = any(v_item_ids);

      select coalesce(jsonb_agg(to_jsonb(li) order by li.id), '[]'::jsonb)
      into v_item_after
      from public.ledger_items li
      where li.id = any(v_item_ids);
      v_repriced_after := v_repriced_after || v_item_after;
    end if;

    v_after := v_after || jsonb_build_array(to_jsonb(v_product));
    v_count := v_count + 1;
  end loop;

  if v_count > 0 then
    insert into public.audit_logs (actor_user_id, action, entity_type, before_json, after_json)
    values (v_uid, 'prices.save', 'products', v_before, v_after);
  end if;

  if jsonb_array_length(v_repriced_before) > 0 then
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json)
    values (v_uid, 'prices.reprice_open_period', 'ledger_items', v_period_id::text, v_repriced_before, v_repriced_after);
  end if;

  return v_count;
end;
$$;

revoke all on function public.save_product_settings(jsonb) from public, anon;
grant execute on function public.save_product_settings(jsonb) to authenticated;

notify pgrst, 'reload schema';
