grant select on table
  public.profiles,
  public.customers,
  public.products,
  public.periods,
  public.customer_period_accounts,
  public.ledger_items,
  public.payments,
  public.inventory_movements,
  public.period_snapshots,
  public.app_settings,
  public.audit_logs
to authenticated;

grant update on table public.products to authenticated;
grant insert, update on table public.app_settings to authenticated;
grant insert on table public.inventory_movements, public.audit_logs to authenticated;
grant usage on sequence public.audit_logs_id_seq to authenticated;
