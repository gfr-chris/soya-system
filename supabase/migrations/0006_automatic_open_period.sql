create function public.ensure_open_period() returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_uid uuid := auth.uid();
  v_period_id uuid;
  v_created boolean := false;
begin
  if v_uid is null or not public.is_staff_plus() then
    raise exception 'forbidden';
  end if;

  select id into v_period_id
  from public.periods
  where status = 'open'
  for update;

  if not found then
    begin
      insert into public.periods (label, opened_by)
      values ('Working Period ' || to_char(now() at time zone 'Asia/Manila', 'YYYY-MM-DD'), v_uid)
      returning id into v_period_id;
      v_created := true;
    exception when unique_violation then
      select id into v_period_id
      from public.periods
      where status = 'open'
      for update;
    end;
  end if;

  if v_period_id is null then
    raise exception 'Could not create or find an open period';
  end if;

  insert into public.customer_period_accounts (period_id, customer_id)
  select v_period_id, c.id
  from public.customers c
  where c.status = 'active'
  on conflict (period_id, customer_id) do nothing;

  if v_created then
    insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, after_json)
    values (v_uid, 'period.open', 'period', v_period_id::text, jsonb_build_object('label', (
      select label from public.periods where id = v_period_id
    )));
  end if;

  return v_period_id;
end;
$$;

revoke all on function public.ensure_open_period() from public, anon;
grant execute on function public.ensure_open_period() to authenticated;
