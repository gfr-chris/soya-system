create table if not exists public.business_expenses (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.periods(id),
  expense_date date not null default current_date,
  category text not null check (category in (
    'raw_materials', 'packaging', 'transport', 'utilities', 'wages', 'rent', 'other'
  )),
  description text not null check (length(btrim(description)) between 1 and 180),
  amount numeric(12,2) not null check (amount > 0),
  created_by uuid not null references public.profiles(user_id),
  created_at timestamptz not null default now()
);

alter table public.periods
  add column if not exists expenses_reviewed_at timestamptz;

create index if not exists business_expenses_period_date_idx
  on public.business_expenses (period_id, expense_date desc);

alter table public.business_expenses enable row level security;
drop policy if exists business_expenses_read on public.business_expenses;
create policy business_expenses_read on public.business_expenses for select
  using (public.is_staff_plus());
drop policy if exists business_expenses_admin_insert on public.business_expenses;
create policy business_expenses_admin_insert on public.business_expenses for insert
  with check (public.is_admin() and created_by = auth.uid());
drop policy if exists business_expenses_admin_delete on public.business_expenses;
create policy business_expenses_admin_delete on public.business_expenses for delete
  using (public.is_admin());

grant select, insert, delete on public.business_expenses to authenticated;

create or replace function public.reset_open_period_expense_review() returns trigger
language plpgsql
security definer
set search_path = public
as $$
begin
  update public.periods
  set expenses_reviewed_at = null
  where id = case when tg_op = 'DELETE' then old.period_id else new.period_id end
    and status = 'open';
  if tg_op = 'DELETE' then return old; end if;
  return new;
end;
$$;

drop trigger if exists business_expenses_reset_review on public.business_expenses;
create trigger business_expenses_reset_review
  after insert or delete on public.business_expenses
  for each row execute function public.reset_open_period_expense_review();
revoke all on function public.reset_open_period_expense_review() from public, anon, authenticated;

-- Keep expenses in owner backups and remove them before the legacy restore deletes periods.
create or replace function public.restore_full_backup(
  p_backup_data jsonb,
  p_exported_at text
) returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_result jsonb;
  v_expense_count integer;
begin
  if coalesce(public.app_role() <> 'owner', true) then
    raise exception 'Only the Owner can restore a full backup';
  end if;
  if p_backup_data is null or jsonb_typeof(p_backup_data->'business_expenses') <> 'array' then
    raise exception 'Backup is missing business expenses';
  end if;

  delete from public.business_expenses;
  v_result := public.restore_full_backup_before_balde_adjustments(p_backup_data, p_exported_at);

  insert into public.business_expenses (
    id, period_id, expense_date, category, description, amount, created_by, created_at
  )
  select x.id, x.period_id, x.expense_date, x.category, x.description, x.amount, x.created_by, x.created_at
  from jsonb_populate_recordset(null::public.business_expenses, p_backup_data->'business_expenses') as x;
  get diagnostics v_expense_count = row_count;

  update public.periods restored
  set expenses_reviewed_at = source.expenses_reviewed_at
  from jsonb_populate_recordset(null::public.periods, p_backup_data->'periods') as source
  where restored.id = source.id;

  update public.ledger_items li
  set balde_adjustment = coalesce(x.balde_adjustment, 0)
  from jsonb_populate_recordset(null::public.ledger_items, p_backup_data->'ledger_items') as x
  where li.id = x.id;

  update public.customer_period_accounts a
  set closing_balance = greatest(
    a.opening_balance
      + coalesce((select sum(li.line_amount) from public.ledger_items li where li.account_id = a.id), 0)
      - coalesce((select sum(p.amount_received) from public.payments p where p.account_id = a.id), 0),
    0
  )
  where a.status = 'closed';

  update public.audit_logs
  set after_json = coalesce(after_json, '{}'::jsonb) || jsonb_build_object('business_expenses', v_expense_count)
  where action = 'backup.restore' and entity_id = p_exported_at;

  return v_result || jsonb_build_object('business_expenses', v_expense_count);
end;
$$;

revoke all on function public.restore_full_backup(jsonb, text) from public, anon;
grant execute on function public.restore_full_backup(jsonb, text) to authenticated;

notify pgrst, 'reload schema';
