-- Restore the product settings RPC if migration 0008 was skipped, or refresh its
-- PostgREST-visible argument signature if the existing definition drifted.
drop function if exists public.save_product_settings(jsonb);

create function public.save_product_settings(p_changes jsonb) returns integer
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
  v_threshold numeric;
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

  for v_change in select value from jsonb_array_elements(p_changes)
  loop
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

    v_price := null;
    v_threshold := null;
    if v_change ? 'current_price' then
      if jsonb_typeof(v_change->'current_price') <> 'number' or v_product.pricing_mode <> 'unit_price' then
        raise exception 'Invalid price for product %', v_product.code;
      end if;
      v_price := (v_change->>'current_price')::numeric;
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
    update public.products
    set current_price = case when v_change ? 'current_price' then v_price else current_price end,
        reorder_threshold = case when v_change ? 'reorder_threshold' then v_threshold else reorder_threshold end
    where id = v_product_id;
    select * into v_product from public.products where id = v_product_id;
    v_after := v_after || jsonb_build_array(to_jsonb(v_product));
    v_count := v_count + 1;
  end loop;

  if v_count > 0 then
    insert into public.audit_logs (actor_user_id, action, entity_type, before_json, after_json)
    values (v_uid, 'prices.save', 'products', v_before, v_after);
  end if;

  return v_count;
end;
$$;

revoke all on function public.save_product_settings(jsonb) from public, anon;
grant execute on function public.save_product_settings(jsonb) to authenticated;

notify pgrst, 'reload schema';
