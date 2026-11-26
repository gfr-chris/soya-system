-- Soya System Manager — initial schema (Guideline v3)
-- Rules baked in: Sago = manual peso amount; 8 stock-tracked items; no sale-derived
-- stock movements; change only when explicitly marked; one open period; immutable
-- snapshots and audit rows; RLS on every table. No passwords stored here (Supabase Auth).

create type public.app_role as enum ('owner', 'admin', 'staff');
create type public.pricing_mode as enum ('unit_price', 'manual_amount');

-- ───────── Tables ─────────
create table public.profiles (
  user_id uuid primary key references auth.users(id) on delete cascade,
  display_name text not null,
  role public.app_role not null default 'staff',
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

create table public.customers (
  id uuid primary key default gen_random_uuid(),
  display_name text not null check (length(trim(display_name)) > 0),
  contact_optional text,
  status text not null default 'active' check (status in ('active', 'archived')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  archived_at timestamptz,
  archived_by uuid references public.profiles(user_id)
);

create table public.products (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  unit text,
  pricing_mode public.pricing_mode not null default 'unit_price',
  current_price numeric(12,2) check (current_price is null or current_price >= 0),
  reorder_threshold numeric(12,2) check (reorder_threshold is null or reorder_threshold >= 0),
  stock_tracked boolean not null default false,
  active boolean not null default true,
  sort_order int not null default 0,
  check ((pricing_mode = 'manual_amount') = (current_price is null)),
  check (stock_tracked = false or pricing_mode = 'unit_price')
);

create table public.periods (
  id uuid primary key default gen_random_uuid(),
  label text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  starts_at timestamptz not null default now(),
  ends_at timestamptz,
  opened_by uuid references public.profiles(user_id),
  closed_by uuid references public.profiles(user_id),
  created_at timestamptz not null default now()
);
-- Only one open period at a time (owner may relax this later).
create unique index one_open_period on public.periods ((status)) where status = 'open';

create table public.customer_period_accounts (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.periods(id),
  customer_id uuid not null references public.customers(id),
  opening_balance numeric(12,2) not null default 0 check (opening_balance >= 0),
  closing_balance numeric(12,2) check (closing_balance is null or closing_balance >= 0),
  status text not null default 'open' check (status in ('open', 'closed')),
  unique (period_id, customer_id)
);

create table public.ledger_items (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.customer_period_accounts(id),
  product_id uuid not null references public.products(id),
  pricing_mode_snapshot public.pricing_mode not null,
  quantity numeric(10,2) check (quantity is null or quantity >= 0),
  unit_price_snapshot numeric(12,2) check (unit_price_snapshot is null or unit_price_snapshot >= 0),
  manual_amount numeric(12,2) check (manual_amount is null or manual_amount >= 0),
  line_amount numeric(12,2) not null check (line_amount >= 0),
  saved_by uuid not null references public.profiles(user_id),
  saved_at timestamptz not null default now(),
  -- Sago-style lines carry only a manual amount; priced lines carry qty + price snapshot.
  check (
    (pricing_mode_snapshot = 'unit_price' and quantity is not null
       and unit_price_snapshot is not null and manual_amount is null)
    or
    (pricing_mode_snapshot = 'manual_amount' and manual_amount is not null
       and quantity is null and unit_price_snapshot is null)
  ),
  unique (account_id, product_id) -- Save upserts; unchanged lines keep their price snapshot
);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  account_id uuid not null references public.customer_period_accounts(id),
  amount_received numeric(12,2) not null check (amount_received >= 0),
  potential_overpayment numeric(12,2) not null default 0 check (potential_overpayment >= 0),
  change_marked boolean not null default false,
  change_amount numeric(12,2) not null default 0 check (change_amount >= 0),
  unclassified_overpayment numeric(12,2) not null default 0 check (unclassified_overpayment >= 0),
  payment_date timestamptz not null default now(),
  note text,
  recorded_by uuid not null references public.profiles(user_id),
  change_marked_by uuid references public.profiles(user_id),
  change_marked_at timestamptz,
  created_at timestamptz not null default now(),
  -- Excess is "change" only after an explicit Mark as Change.
  check (
    (change_marked and change_amount = potential_overpayment and change_marked_by is not null)
    or (not change_marked and change_amount = 0)
  ),
  check (unclassified_overpayment = potential_overpayment - change_amount)
);

create table public.inventory_movements (
  id uuid primary key default gen_random_uuid(),
  product_id uuid not null references public.products(id),
  period_id uuid references public.periods(id),
  -- Initial release: no sale-derived movements while deductions are on hold.
  movement_type text not null check (movement_type in ('opening', 'manual_adjustment')),
  quantity_delta numeric(12,2) not null,
  note text,
  recorded_by uuid not null references public.profiles(user_id),
  created_at timestamptz not null default now()
);

create table public.period_snapshots (
  id uuid primary key default gen_random_uuid(),
  period_id uuid not null references public.periods(id),
  snapshot_data jsonb not null,
  summary_totals jsonb not null,
  created_by uuid not null references public.profiles(user_id),
  created_at timestamptz not null default now()
);

create table public.app_settings (
  key text primary key,
  value_json jsonb not null,
  updated_by uuid references public.profiles(user_id),
  updated_at timestamptz not null default now()
);

create table public.audit_logs (
  id bigint generated always as identity primary key,
  actor_user_id uuid references public.profiles(user_id),
  action text not null,
  entity_type text not null,
  entity_id text,
  before_json jsonb,
  after_json jsonb,
  created_at timestamptz not null default now()
);

-- ───────── Integrity triggers ─────────
create function public.guard_tracked_inventory() returns trigger
language plpgsql as $$
begin
  if not exists (select 1 from public.products where id = new.product_id and stock_tracked) then
    raise exception 'Product is not stock-tracked; no inventory records allowed';
  end if;
  return new;
end $$;
create trigger inventory_tracked_only before insert or update on public.inventory_movements
  for each row execute function public.guard_tracked_inventory();

create function public.block_mutation() returns trigger
language plpgsql as $$
begin
  raise exception '% rows are immutable', tg_table_name;
end $$;
create trigger snapshots_immutable before update or delete on public.period_snapshots
  for each row execute function public.block_mutation();
create trigger audit_immutable before update or delete on public.audit_logs
  for each row execute function public.block_mutation();

-- ───────── Role helpers ─────────
create function public.app_role() returns public.app_role
language sql stable security definer set search_path = public as $$
  select role from public.profiles where user_id = auth.uid() and is_active
$$;
create function public.is_admin() returns boolean
language sql stable security definer set search_path = public as $$
  select coalesce(public.app_role() in ('owner', 'admin'), false)
$$;
create function public.is_staff_plus() returns boolean
language sql stable security definer set search_path = public as $$
  select public.app_role() is not null
$$;

-- ───────── Row Level Security ─────────
do $$
declare t text;
begin
  foreach t in array array['profiles','customers','products','periods','customer_period_accounts',
    'ledger_items','payments','inventory_movements','period_snapshots','app_settings','audit_logs']
  loop execute format('alter table public.%I enable row level security', t); end loop;
end $$;

-- profiles: admins cannot touch the owner; nobody can promote to owner except owner.
create policy profiles_read on public.profiles for select
  using (user_id = auth.uid() or public.is_admin());
create policy profiles_owner_all on public.profiles for all
  using (public.app_role() = 'owner') with check (public.app_role() = 'owner');
create policy profiles_admin_write on public.profiles for all
  using (public.app_role() = 'admin' and role <> 'owner')
  with check (public.app_role() = 'admin' and role <> 'owner');

-- Read access: any active user. Write access by role.
do $$
declare t text;
begin
  foreach t in array array['customers','products','periods','customer_period_accounts',
    'ledger_items','payments','inventory_movements','period_snapshots','app_settings']
  loop execute format('create policy %I on public.%I for select using (public.is_staff_plus())',
                      t || '_read', t); end loop;
end $$;

-- Customers: admin creates/edits/archives; permanent delete is admin-only too.
create policy customers_admin_write on public.customers for all
  using (public.is_admin()) with check (public.is_admin());

-- Staff may save ledger lines, accounts and payments (explicit Save only).
create policy accounts_staff_write on public.customer_period_accounts for all
  using (public.is_staff_plus()) with check (public.is_staff_plus());
create policy ledger_staff_write on public.ledger_items for all
  using (public.is_staff_plus()) with check (public.is_staff_plus() and saved_by = auth.uid());
create policy payments_staff_write on public.payments for all
  using (public.is_staff_plus()) with check (public.is_staff_plus() and recorded_by = auth.uid());

-- Admin-managed configuration, periods, stock and snapshots.
create policy products_admin_write on public.products for all
  using (public.is_admin()) with check (public.is_admin());
create policy settings_admin_write on public.app_settings for all
  using (public.is_admin()) with check (public.is_admin());
create policy periods_admin_write on public.periods for all
  using (public.is_admin()) with check (public.is_admin());
create policy inventory_admin_insert on public.inventory_movements for insert
  with check (public.is_admin() and recorded_by = auth.uid());
create policy snapshots_admin_insert on public.period_snapshots for insert
  with check (public.is_admin() and created_by = auth.uid());

-- Audit: any active user appends their own events; admins read; no update/delete.
create policy audit_insert on public.audit_logs for insert
  with check (public.is_staff_plus() and actor_user_id = auth.uid());
create policy audit_admin_read on public.audit_logs for select using (public.is_admin());

-- ───────── Seed: product catalog ─────────
-- Eight stock-tracked items only. Sago is manual_amount (no price). Prices left null/0 for owner to set.
insert into public.products (code, name, unit, pricing_mode, current_price, stock_tracked, sort_order) values
  ('balde',       'Balde',            'balde',  'unit_price',    0,    false, 1),
  ('cup_3oz',     '3oz Cup',          'pc',     'unit_price',    0,    true,  2),
  ('cup_5oz',     '5oz Cup',          'pc',     'unit_price',    0,    true,  3),
  ('cup_6oz',     '6oz Cup',          'pc',     'unit_price',    0,    true,  4),
  ('cup_7oz',     '7oz Cup',          'pc',     'unit_price',    0,    true,  5),
  ('cup_8oz',     '8oz Cup',          'pc',     'unit_price',    0,    true,  6),
  ('cup_10oz',    '10oz Cup',         'pc',     'unit_price',    0,    true,  7),
  ('sago',        'Sago Amount (₱)',  'peso',   'manual_amount', null, false, 8),
  ('sugar',       'Sugar',            'pack',   'unit_price',    0,    true,  9),
  ('bottle',      'Bottle',           'pc',     'unit_price',    0,    true,  10),
  ('bottle_soya', 'Bottle with Soya', 'pc',     'unit_price',    0,    false, 11),
  ('tabo',        'Tabo',             'pc',     'unit_price',    0,    false, 12);

insert into public.app_settings (key, value_json) values
  ('soya_bean_formula', '{"multiplier": 1, "adder": 0}');
-- Owner bootstrap: create the user in Supabase Auth, then insert their profiles row with role 'owner'
-- via the SQL editor (never ship a default admin credential).
