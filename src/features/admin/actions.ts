'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { audit, requireUser } from '@/lib/auth';
import { MAX_CUSTOMERS_PER_BATCH, parseCustomerNames } from './customer-input';
import { getStockUnitOptions } from '@/features/inventory/data';

const num = (v: FormDataEntryValue | null) => {
  if (typeof v !== 'string' || v.trim() === '') throw new RangeError('Enter a value for every price and reorder threshold');
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) throw new RangeError('Values must be valid numbers zero or more');
  return n;
};
const revalidateCustomerData = () => {
  for (const path of ['/customers', '/ledger', '/dashboard', '/periods', '/reports']) revalidatePath(path);
};
const formulaNumber = (fd: FormData, key: 'multiplier' | 'adder') => {
  const raw = fd.get(key);
  if (typeof raw !== 'string' || raw.trim() === '') throw new RangeError('Soya bean multiplier and adder are required');
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Soya bean multiplier and adder must be valid non-negative numbers');
  return value;
};

export async function addCustomers(fd: FormData) {
  const { sb } = await requireUser('admin');
  const rawNames = fd.get('names');
  if (typeof rawNames !== 'string') throw new RangeError('Customer names are required');
  const names = parseCustomerNames(rawNames);
  const { data: createdCount, error } = await sb.rpc('create_customers', { p_names: names });
  if (error) throw new Error(error.message);
  if (createdCount !== names.length) throw new Error('The created customer count did not match the request');
  revalidateCustomerData();
}

export async function archiveCustomers(fd: FormData) {
  const { sb } = await requireUser('admin');
  const rawIds = fd.getAll('customerIds');
  const ids = [...new Set(rawIds.filter((value): value is string => typeof value === 'string').map((id) => id.trim()))];
  if (ids.length === 0) throw new RangeError('Select at least one active customer to archive');
  if (ids.length > MAX_CUSTOMERS_PER_BATCH) {
    throw new RangeError(`Archive no more than ${MAX_CUSTOMERS_PER_BATCH} customers at a time`);
  }
  if (ids.some((id) => !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(id))) {
    throw new RangeError('One or more selected customers are invalid');
  }
  const { data: archivedCount, error } = await sb.rpc('archive_customers', { p_customer_ids: ids });
  if (error) throw new Error(error.message);
  if (archivedCount !== ids.length) throw new Error('The archived customer count did not match the request');
  revalidateCustomerData();
}

export async function setCustomerStatus(fd: FormData) {
  const { sb } = await requireUser('admin');
  const id = String(fd.get('id')); const status = String(fd.get('status'));
  if (status !== 'active' && status !== 'archived') throw new RangeError('Invalid customer status');
  const { error } = await sb.rpc('set_customer_status', { p_customer_id: id, p_status: status });
  if (error) throw new Error(error.message);
  revalidateCustomerData();
}

export type PriceSaveState = { status: 'idle' | 'success' | 'error'; message: string };

export async function savePrices(_previousState: PriceSaveState, fd: FormData): Promise<PriceSaveState> {
  const { sb } = await requireUser('admin');
  try {
    const updates = new Map<string, { id: string; current_price?: number; reorder_threshold?: number }>();
    const fieldPattern = /^(price|thr)_([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/i;
    for (const [key, value] of fd.entries()) {
      const match = fieldPattern.exec(key);
      if (!match) continue;
      const [, field, id] = match;
      const patch = updates.get(id) ?? { id };
      if (field === 'price') patch.current_price = num(value);
      else patch.reorder_threshold = num(value);
      updates.set(id, patch);
    }
    if (updates.size === 0) return { status: 'error', message: 'No prices or reorder thresholds were submitted.' };
    const { data, error } = await sb.rpc('save_product_settings', { p_changes: [...updates.values()] });
    if (error) throw new Error(error.message);
    if (data !== updates.size) throw new Error(`Saved ${data ?? 0} of ${updates.size} product settings.`);
    revalidatePath('/ledger');
    revalidatePath('/settings');
    revalidatePath('/inventory');
    revalidatePath('/dashboard');
    revalidatePath('/periods');
    revalidatePath('/reports');
    return {
      status: 'success',
      message: `${data} product setting${data === 1 ? '' : 's'} saved. Price changes recalculate saved lines in the open period.`,
    };
  } catch (error) {
    const detail = error instanceof Error ? error.message : 'An unexpected error occurred.';
    console.error('[settings.savePrices]', error);
    return { status: 'error', message: `Prices could not be saved. ${detail}` };
  }
}

export async function saveFormula(fd: FormData) {
  const { sb, user } = await requireUser('owner');
  const value = { multiplier: formulaNumber(fd, 'multiplier'), adder: formulaNumber(fd, 'adder') };
  const { error } = await sb.from('app_settings').upsert({
    key: 'soya_bean_formula', value_json: value, updated_by: user.id, updated_at: new Date().toISOString(),
  });
  if (error) throw new Error(error.message);
  const { error: auditError } = await sb.from('audit_logs').insert({
    actor_user_id: user.id, action: 'settings.formula', entity_type: 'app_settings',
    entity_id: 'soya_bean_formula', before_json: null, after_json: value,
  });
  if (auditError) throw new Error(auditError.message);
  revalidatePath('/settings');
  revalidatePath('/ledger');
  revalidatePath('/dashboard');
}

export async function recordStock(fd: FormData) {
  const { sb, user } = await requireUser('admin');
  if (fd.get('confirm') !== 'on') return;
  const productId = fd.get('product');
  const movementType = fd.get('type');
  const rawQuantity = fd.get('qty');
  const unit = fd.get('unit');
  if (typeof productId !== 'string' || !/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(productId)) {
    throw new RangeError('Choose a valid inventory item');
  }
  if (movementType !== 'opening' && movementType !== 'manual_adjustment') {
    throw new RangeError('Choose an opening count or manual adjustment');
  }
  if (typeof rawQuantity !== 'string' || rawQuantity.trim() === '' || !Number.isFinite(Number(rawQuantity))) {
    throw new RangeError('Enter a valid stock quantity');
  }
  const enteredQuantity = Number(rawQuantity);
  if (movementType === 'opening' && enteredQuantity < 0) throw new RangeError('An opening count cannot be negative');
  const { data: product, error: productError } = await sb.from('products')
    .select('id,code').eq('id', productId).eq('stock_tracked', true).single();
  if (productError || !product) throw new RangeError('Choose a valid inventory item');
  if (typeof unit !== 'string') throw new RangeError('Choose a quantity unit');
  const selectedUnit = getStockUnitOptions(product.code).find((option) => option.value === unit);
  if (!selectedUnit) throw new RangeError('That quantity unit is not valid for this item');
  const row = {
    product_id: productId,
    movement_type: movementType,
    quantity_delta: enteredQuantity * selectedUnit.factor,
    note: String(fd.get('note') ?? '').trim(),
    recorded_by: user.id,
  };
  const { error } = await sb.from('inventory_movements').insert(row);
  if (error) throw new Error(error.message);
  await audit(sb, user.id, 'stock.record', 'inventory_movements', row.product_id, null, {
    ...row, entered_quantity: enteredQuantity, entered_unit: unit,
  });
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
}

export async function closePeriod(fd: FormData) {
  const { sb } = await requireUser('admin');
  if (fd.get('confirm') !== 'on') return;
  const { error } = await sb.rpc('close_period', { p_label: String(fd.get('label') || `Period ${new Date().toISOString().slice(0, 10)}`) });
  if (error) throw new Error(error.message);
  revalidatePath('/', 'layout');
  redirect('/periods');
}

export async function restorePeriodSnapshot(fd: FormData) {
  const { sb } = await requireUser('admin');
  const snapshotId = String(fd.get('snapshotId') ?? '');
  const label = String(fd.get('label') ?? '').trim();
  if (fd.get('confirm') !== 'on') throw new Error('Confirm the period restore before continuing');
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(snapshotId)) {
    throw new Error('Invalid period snapshot');
  }
  if (!label || label.length > 120) throw new RangeError('Restored period label must be between 1 and 120 characters');
  const { error } = await sb.rpc('restore_period_snapshot', { p_snapshot_id: snapshotId, p_new_label: label });
  if (error) throw new Error(error.message);
  revalidatePath('/', 'layout');
  redirect('/periods');
}
