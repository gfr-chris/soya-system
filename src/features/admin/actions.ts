'use server';
import { revalidatePath } from 'next/cache';
import { redirect } from 'next/navigation';
import { audit, requireUser } from '@/lib/auth';

const num = (v: FormDataEntryValue | null) => { const n = Number(v); if (!(n >= 0)) throw new RangeError('Value must be zero or more'); return n; };
const formulaNumber = (fd: FormData, key: 'multiplier' | 'adder') => {
  const raw = fd.get(key);
  if (typeof raw !== 'string' || raw.trim() === '') throw new RangeError('Soya bean multiplier and adder are required');
  const value = Number(raw);
  if (!Number.isFinite(value) || value < 0) throw new RangeError('Soya bean multiplier and adder must be valid non-negative numbers');
  return value;
};

export async function addCustomer(fd: FormData) {
  const { sb } = await requireUser('admin');
  const name = String(fd.get('name') ?? '').trim();
  if (!name || name.length > 120) throw new RangeError('Customer name must be between 1 and 120 characters');
  const { error } = await sb.rpc('create_customer', { p_name: name });
  if (error) throw new Error(error.message);
  revalidatePath('/customers');
}

export async function setCustomerStatus(fd: FormData) {
  const { sb } = await requireUser('admin');
  const id = String(fd.get('id')); const status = String(fd.get('status'));
  if (status !== 'active' && status !== 'archived') throw new RangeError('Invalid customer status');
  const { error } = await sb.rpc('set_customer_status', { p_customer_id: id, p_status: status });
  if (error) throw new Error(error.message);
  revalidatePath('/customers');
}

export async function savePrices(fd: FormData) {
  const { sb } = await requireUser('admin');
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
  if (updates.size === 0) return;
  const { error } = await sb.rpc('save_product_settings', { p_changes: [...updates.values()] });
  if (error) throw new Error(error.message);
  revalidatePath('/ledger');
  revalidatePath('/settings');
  revalidatePath('/inventory');
  revalidatePath('/dashboard');
}

export async function saveFormula(fd: FormData) {
  const { sb, user } = await requireUser('admin');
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
  const row = { product_id: String(fd.get('product')), movement_type: String(fd.get('type')), quantity_delta: Number(fd.get('qty')), note: String(fd.get('note') ?? ''), recorded_by: user.id };
  const { error } = await sb.from('inventory_movements').insert(row);
  if (error) throw new Error(error.message);
  await audit(sb, user.id, 'stock.record', 'inventory_movements', row.product_id, null, row);
  revalidatePath('/inventory');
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
