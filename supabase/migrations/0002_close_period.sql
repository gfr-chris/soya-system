-- Period Closing: the ONLY day-reset. Atomic: closing balances, immutable snapshot, next period with carry-forward.
create function public.close_period(p_label text) returns uuid
language plpgsql security definer set search_path = public as $$
declare v_old public.periods; v_new uuid; v_uid uuid := auth.uid();
begin
  if not public.is_admin() then raise exception 'forbidden'; end if;
  select * into v_old from public.periods where status = 'open' for update;
  if not found then raise exception 'no open period'; end if;

  update public.customer_period_accounts a set status = 'closed',
    closing_balance = greatest(a.opening_balance
      + coalesce((select sum(line_amount) from public.ledger_items l where l.account_id = a.id), 0)
      - coalesce((select sum(amount_received) from public.payments p where p.account_id = a.id), 0), 0)
  where a.period_id = v_old.id;

  insert into public.period_snapshots (period_id, snapshot_data, summary_totals, created_by)
  select v_old.id,
    jsonb_build_object(
      'accounts', coalesce((select jsonb_agg(to_jsonb(a)) from public.customer_period_accounts a where a.period_id = v_old.id), '[]'),
      'ledger_items', coalesce((select jsonb_agg(to_jsonb(l)) from public.ledger_items l join public.customer_period_accounts a on a.id = l.account_id where a.period_id = v_old.id), '[]'),
      'payments', coalesce((select jsonb_agg(to_jsonb(p)) from public.payments p join public.customer_period_accounts a on a.id = p.account_id where a.period_id = v_old.id), '[]')),
    jsonb_build_object(
      'accounts', (select count(*) from public.customer_period_accounts a where a.period_id = v_old.id),
      'sales', coalesce((select sum(l.line_amount) from public.ledger_items l join public.customer_period_accounts a on a.id = l.account_id where a.period_id = v_old.id), 0),
      'payments', coalesce((select sum(p.amount_received) from public.payments p join public.customer_period_accounts a on a.id = p.account_id where a.period_id = v_old.id), 0),
      'outstanding', coalesce((select sum(closing_balance) from public.customer_period_accounts a where a.period_id = v_old.id), 0)),
    v_uid;

  update public.periods set status = 'closed', ends_at = now(), closed_by = v_uid where id = v_old.id;
  insert into public.periods (label, opened_by) values (p_label, v_uid) returning id into v_new;

  insert into public.customer_period_accounts (period_id, customer_id, opening_balance)
  select v_new, a.customer_id, a.closing_balance from public.customer_period_accounts a
  join public.customers c on c.id = a.customer_id
  where a.period_id = v_old.id and (c.status = 'active' or a.closing_balance > 0);

  insert into public.audit_logs (actor_user_id, action, entity_type, entity_id, before_json, after_json)
  values (v_uid, 'period.close', 'period', v_old.id::text, to_jsonb(v_old), jsonb_build_object('new_period', v_new));
  return v_new;
end $$;
revoke all on function public.close_period(text) from public, anon;
grant execute on function public.close_period(text) to authenticated;

insert into public.periods (label) values ('Period 1');
