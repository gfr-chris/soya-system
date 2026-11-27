create function public.create_customers(p_names text[]) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_period_id uuid;
  v_customer_id uuid;
  v_name text;
  v_created integer := 0;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_names is null or cardinality(p_names) = 0 then
    raise exception 'Customer names must be a non-empty list';
  end if;
  if cardinality(p_names) > 500 then
    raise exception 'Add no more than 500 customers at a time';
  end if;

  select id into v_period_id
  from public.periods
  where status = 'open'
  for update;
  if not found then
    raise exception 'No open period';
  end if;

  foreach v_name in array p_names
  loop
    if v_name is null or length(trim(v_name)) = 0 or length(trim(v_name)) > 120 then
      raise exception 'Customer names must be between 1 and 120 characters';
    end if;

    insert into public.customers (display_name)
    values (trim(v_name))
    returning id into v_customer_id;

    insert into public.customer_period_accounts (period_id, customer_id)
    values (v_period_id, v_customer_id);

    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, after_json)
    values (
      v_uid, 'customer.create', 'customer', v_customer_id::text,
      jsonb_build_object('display_name', trim(v_name))
    );
    v_created := v_created + 1;
  end loop;

  return v_created;
end;
$$;

revoke all on function public.create_customers(text[]) from public, anon;
grant execute on function public.create_customers(text[]) to authenticated;

create function public.archive_customers(p_customer_ids uuid[]) returns integer
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_customer_id uuid;
  v_before jsonb;
  v_after jsonb;
  v_archived integer := 0;
begin
  if not public.is_admin() then
    raise exception 'forbidden';
  end if;
  if p_customer_ids is null or cardinality(p_customer_ids) = 0 then
    raise exception 'Select at least one active customer to archive';
  end if;
  if cardinality(p_customer_ids) > 500 then
    raise exception 'Archive no more than 500 customers at a time';
  end if;
  if exists (select 1 from unnest(p_customer_ids) as selected(id) where id is null) then
    raise exception 'Customer IDs must be valid';
  end if;

  for v_customer_id in
    select distinct selected.id
    from unnest(p_customer_ids) as selected(id)
    order by selected.id
  loop
    select to_jsonb(c) into v_before
    from public.customers c
    where c.id = v_customer_id and c.status = 'active'
    for update;
    if not found then
      raise exception 'Customer % is missing or is not active', v_customer_id;
    end if;

    update public.customers
    set status = 'archived',
        updated_at = now(),
        archived_at = now(),
        archived_by = v_uid
    where id = v_customer_id
    returning to_jsonb(customers) into v_after;

    insert into public.audit_logs (
      actor_user_id, action, entity_type, entity_id, before_json, after_json
    ) values (
      v_uid, 'customer.archive', 'customer', v_customer_id::text, v_before, v_after
    );
    v_archived := v_archived + 1;
  end loop;

  return v_archived;
end;
$$;

revoke all on function public.archive_customers(uuid[]) from public, anon;
grant execute on function public.archive_customers(uuid[]) to authenticated;
