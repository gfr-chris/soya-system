'use server';
import { revalidatePath } from 'next/cache';
import { adjustBalde, computeAccount, lineAmount } from '@/lib/domain/ledger';
import { audit, requireUser } from '@/lib/auth';

const r2 = (n: number) => Math.round(n * 100) / 100;

/** Explicit Save: validates, snapshots prices, writes lines + payment, audits. Amounts are recomputed server-side. */
export async function saveEntry(i: { accountId: string; values: Record<string, number>; payment: number; markChange: boolean }): Promise<{ error?: string }> {
  try {
    const { sb, user } = await requireUser();
    const [{ data: prods }, { data: acct }, { data: items }, { data: pays }] = await Promise.all([
      sb.from('products').select('*').eq('active', true),
      sb.from('customer_period_accounts').select('opening_balance,status').eq('id', i.accountId).single(),
      sb.from('ledger_items').select('*').eq('account_id', i.accountId),
      sb.from('payments').select('amount_received').eq('account_id', i.accountId),
    ]);
    if (!acct || acct.status !== 'open') return { error: 'Account is not in the open period' };
    if (!(i.payment >= 0)) return { error: 'Invalid payment' };

    const rows: any[] = [];
    for (const p of prods ?? []) {
      const v = i.values[p.id];
      if (v === undefined) continue;
      if (!(v >= 0)) throw new RangeError(`${p.name}: value must be zero or more`);
      if (p.code === 'balde') adjustBalde(0, v); // enforces 0.25 steps
      const manual = p.pricing_mode === 'manual_amount';
      const old = (items ?? []).find((x: any) => x.product_id === p.id);
      // Unchanged lines keep their price snapshot; edited/new lines use the saved current price.
      const price = manual ? null : old && Number(old.quantity) === v ? Number(old.unit_price_snapshot) : Number(p.current_price);
      rows.push({
        account_id: i.accountId, product_id: p.id, pricing_mode_snapshot: p.pricing_mode,
        quantity: manual ? null : v, unit_price_snapshot: price, manual_amount: manual ? v : null,
        line_amount: manual ? lineAmount({ mode: 'manual_amount', amount: v }) : lineAmount({ mode: 'unit_price', quantity: v, unitPrice: price! }),
        saved_by: user.id, saved_at: new Date().toISOString(),
      });
    }
    if (rows.length) {
      const { error } = await sb.from('ledger_items').upsert(rows, { onConflict: 'account_id,product_id' });
      if (error) throw new Error(error.message);
    }
    // No stock movement is created here — sales-based deductions are on hold.

    const { data: all } = await sb.from('ledger_items').select('line_amount').eq('account_id', i.accountId);
    const charges = r2((all ?? []).reduce((s: number, x: any) => s + Number(x.line_amount), 0));
    const prevPaid = (pays ?? []).reduce((s: number, x: any) => s + Number(x.amount_received), 0);
    const base = { previousBalance: Number(acct.opening_balance), charges };
    const before = computeAccount({ ...base, payment: prevPaid, markedAsChange: false });
    const after = computeAccount({ ...base, payment: prevPaid + i.payment, markedAsChange: i.markChange });

    if (i.payment > 0) {
      const potential = r2(after.potentialOverpayment - before.potentialOverpayment);
      const marked = i.markChange && potential > 0; // change only when explicitly marked
      const { error } = await sb.from('payments').insert({
        account_id: i.accountId, amount_received: i.payment, potential_overpayment: potential,
        change_marked: marked, change_amount: marked ? potential : 0, unclassified_overpayment: marked ? 0 : potential,
        recorded_by: user.id, change_marked_by: marked ? user.id : null, change_marked_at: marked ? new Date().toISOString() : null,
      });
      if (error) throw new Error(error.message);
    }
    await audit(sb, user.id, 'ledger.save', 'customer_period_account', i.accountId, null, { values: i.values, payment: i.payment, markedAsChange: i.markChange });
    revalidatePath('/ledger');
    return {};
  } catch (e) { return { error: (e as Error).message }; }
}
