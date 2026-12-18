import { createHash, timingSafeEqual } from 'node:crypto';

export const BACKUP_TABLES = [
  'profiles',
  'customers',
  'products',
  'periods',
  'customer_period_accounts',
  'ledger_items',
  'payments',
  'business_expenses',
  'inventory_movements',
  'period_snapshots',
  'app_settings',
  'audit_logs',
] as const;

const TABLE_FIELDS: Record<(typeof BACKUP_TABLES)[number], readonly string[]> = {
  profiles: ['user_id', 'display_name', 'role', 'is_active', 'created_at'],
  customers: ['id', 'display_name', 'contact_optional', 'status', 'created_at', 'updated_at', 'archived_at', 'archived_by'],
  products: ['id', 'code', 'name', 'unit', 'pricing_mode', 'current_price', 'reorder_threshold', 'stock_tracked', 'active', 'sort_order'],
  periods: ['id', 'label', 'status', 'starts_at', 'ends_at', 'opened_by', 'closed_by', 'created_at', 'expenses_reviewed_at'],
  customer_period_accounts: ['id', 'period_id', 'customer_id', 'opening_balance', 'closing_balance', 'status'],
  ledger_items: ['id', 'account_id', 'product_id', 'pricing_mode_snapshot', 'quantity', 'balde_adjustment', 'unit_price_snapshot', 'manual_amount', 'line_amount', 'saved_by', 'saved_at'],
  payments: ['id', 'account_id', 'amount_received', 'potential_overpayment', 'change_marked', 'change_amount', 'unclassified_overpayment', 'payment_date', 'note', 'recorded_by', 'change_marked_by', 'change_marked_at', 'created_at'],
  business_expenses: ['id', 'period_id', 'expense_date', 'category', 'description', 'amount', 'created_by', 'created_at'],
  inventory_movements: ['id', 'product_id', 'period_id', 'movement_type', 'quantity_delta', 'note', 'recorded_by', 'created_at'],
  period_snapshots: ['id', 'period_id', 'snapshot_data', 'summary_totals', 'created_by', 'created_at'],
  app_settings: ['key', 'value_json', 'updated_by', 'updated_at'],
  audit_logs: ['id', 'actor_user_id', 'action', 'entity_type', 'entity_id', 'before_json', 'after_json', 'created_at'],
};

export type ValidatedBackup = {
  app: 'soya-system';
  schemaVersion: 2;
  exportedAt: string;
  counts: Record<(typeof BACKUP_TABLES)[number], number>;
  data: Record<(typeof BACKUP_TABLES)[number], Record<string, unknown>[]>;
  checksum: string;
};

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

function assertExactKeys(value: Record<string, unknown>, expected: readonly string[], label: string) {
  const keys = Object.keys(value);
  if (keys.length !== expected.length || keys.some((key) => !expected.includes(key))) {
    throw new Error(`${label} contains missing or unexpected fields`);
  }
}

function assertNoCredentialKeys(value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach(assertNoCredentialKeys);
    return;
  }
  if (!isRecord(value)) return;
  for (const [key, nested] of Object.entries(value)) {
    if (/(?:password|passwd|token|secret|api[_-]?key|service[_-]?role)/i.test(key)) {
      throw new Error('Backup contains a forbidden credential or secret field');
    }
    assertNoCredentialKeys(nested);
  }
}

export function validateBackupPackage(input: unknown): ValidatedBackup {
  if (!isRecord(input)) throw new Error('Backup file must contain a JSON object');
  assertExactKeys(input, ['app', 'schemaVersion', 'exportedAt', 'counts', 'data', 'checksum'], 'Backup');
  if (input.app !== 'soya-system' || input.schemaVersion !== 2) {
    throw new Error('Unsupported backup application or version. Create a fresh version 2 backup.');
  }
  if (typeof input.exportedAt !== 'string' || !Number.isFinite(Date.parse(input.exportedAt))) {
    throw new Error('Backup export timestamp is invalid');
  }
  if (!isRecord(input.counts) || !isRecord(input.data)) {
    throw new Error('Backup counts and data sections are required');
  }
  const legacyTables = BACKUP_TABLES.filter((table) => table !== 'business_expenses');
  const hasExpenses = Object.prototype.hasOwnProperty.call(input.data, 'business_expenses');
  const tables = hasExpenses ? BACKUP_TABLES : legacyTables;
  assertExactKeys(input.counts, tables, 'Backup counts');
  assertExactKeys(input.data, tables, 'Backup data');

  const counts = {} as ValidatedBackup['counts'];
  const data = {} as ValidatedBackup['data'];
  for (const table of BACKUP_TABLES) {
    const records = (input.data[table] ?? []) as unknown;
    if (!Array.isArray(records)) throw new Error(`Backup section "${table}" must be an array`);
    const reportedCount = input.counts[table] ?? (table === 'business_expenses' ? 0 : undefined);
    if (typeof reportedCount !== 'number' || !Number.isSafeInteger(reportedCount) || reportedCount !== records.length) {
      throw new Error(`Backup record count does not match "${table}"`);
    }
    const validatedRows: Record<string, unknown>[] = [];
    for (const [index, row] of records.entries()) {
      if (!isRecord(row)) throw new Error(`Backup row ${index + 1} in "${table}" is invalid`);
      if (Object.keys(row).some((key) => !TABLE_FIELDS[table].includes(key))) {
        throw new Error(`Backup row ${index + 1} in "${table}" contains unexpected fields`);
      }
      validatedRows.push(row);
    }
    counts[table] = reportedCount;
    data[table] = validatedRows;
  }
  assertNoCredentialKeys(data);

  if (typeof input.checksum !== 'string' || !/^[a-f\d]{64}$/i.test(input.checksum)) {
    throw new Error('Backup checksum is missing or malformed');
  }
  const originalUnsigned = {
    app: input.app,
    schemaVersion: input.schemaVersion,
    exportedAt: input.exportedAt,
    counts: input.counts,
    data: input.data,
  };
  const expected = createHash('sha256').update(JSON.stringify(originalUnsigned)).digest();
  const provided = Buffer.from(input.checksum, 'hex');
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) {
    throw new Error('Backup checksum does not match; the file may be damaged or modified');
  }
  return {
    app: 'soya-system', schemaVersion: 2, exportedAt: input.exportedAt,
    counts, data, checksum: input.checksum,
  };
}
