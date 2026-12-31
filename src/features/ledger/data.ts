import { isLedgerProductCode } from '@/lib/domain/ledger';

export type LedgerRow = {
  accountId: string;
  customerId: string;
  name: string;
  opening: number;
  paid: number;
  markedChange?: boolean;
  items: Record<string, { value: number; adjustment?: number; price: number | null }>;
};

type LoadedLedger = { period: any; products: any[]; rows: LedgerRow[] };
const ledgerRequestCache = new WeakMap<object, Promise<LoadedLedger>>();

async function queryOpenLedger(sb: any): Promise<LoadedLedger> {
  const { data: periodId, error: ensureError } = await sb.rpc('ensure_open_period');
  if (ensureError) throw new Error(ensureError.message);
  const [{ data: period, error: periodError }, { data: products, error: productsError }, { data: accounts, error: accountsError }] = await Promise.all([
    sb.from('periods').select('*').eq('id', periodId).single(),
    sb.from('products').select('*').eq('active', true).order('sort_order'),
    sb.from('customer_period_accounts')
      .select('id,customer_id,opening_balance,customers(display_name,status),ledger_items(product_id,quantity,balde_adjustment,manual_amount,unit_price_snapshot),payments(amount_received)')
      .eq('period_id', periodId),
  ]);
  if (periodError) throw new Error(periodError.message);
  if (productsError) throw new Error(productsError.message);
  if (accountsError) throw new Error(accountsError.message);
  const rows: LedgerRow[] = (accounts ?? [])
    .filter((a: any) => a.customers?.status === 'active')
    .map((a: any) => ({
      accountId: a.id, customerId: a.customer_id, name: a.customers.display_name, opening: Number(a.opening_balance),
      paid: a.payments.reduce((s: number, p: any) => s + Number(p.amount_received), 0),
      items: Object.fromEntries(a.ledger_items.map((i: any) => [i.product_id, {
        value: Number(i.manual_amount ?? i.quantity), adjustment: Number(i.balde_adjustment ?? 0),
        price: i.unit_price_snapshot === null ? null : Number(i.unit_price_snapshot) }])),
    }))
    .sort((a: LedgerRow, b: LedgerRow) => a.name.localeCompare(b.name));
  return { period, products: (products ?? []).filter((p: any) => isLedgerProductCode(p.code)), rows };
}

export async function loadLedger(sb: any): Promise<LoadedLedger> {
  if (typeof sb !== 'object' || sb === null) return queryOpenLedger(sb);
  const existing = ledgerRequestCache.get(sb);
  if (existing) return existing;
  const pending = queryOpenLedger(sb).catch((error) => {
    ledgerRequestCache.delete(sb);
    throw error;
  });
  ledgerRequestCache.set(sb, pending);
  return pending;
}

export async function loadHistoricalLedger(sb: any, periodId: string) {
  const [{ data: period, error: periodError }, { data: products, error: productsError }, { data: accounts, error: accountsError }] = await Promise.all([
    sb.from('periods').select('id,label,status,starts_at,ends_at').eq('id', periodId).eq('status', 'closed').single(),
    sb.from('products').select('*').order('sort_order'),
    sb.from('customer_period_accounts')
      .select('id,customer_id,opening_balance,customers(display_name),ledger_items(product_id,quantity,balde_adjustment,manual_amount,unit_price_snapshot,line_amount),payments(amount_received,change_amount)')
      .eq('period_id', periodId),
  ]);
  if (periodError) throw new Error(periodError.message);
  if (productsError) throw new Error(productsError.message);
  if (accountsError) throw new Error(accountsError.message);
  const rows: LedgerRow[] = (accounts ?? [])
    .map((account: any) => {
      const opening = Number(account.opening_balance);
      const paid = account.payments.reduce((sum: number, payment: any) => sum + Number(payment.amount_received), 0);
      const charges = account.ledger_items.reduce((sum: number, item: any) => sum + Number(item.line_amount), 0);
      const overpayment = Math.max(paid - opening - charges, 0);
      const recordedChange = account.payments.reduce((sum: number, payment: any) => sum + Number(payment.change_amount), 0);
      return {
        accountId: account.id,
        customerId: account.customer_id,
        name: account.customers?.display_name ?? 'Customer no longer available',
        opening,
        paid,
        markedChange: overpayment > 0 && Math.round(recordedChange * 100) >= Math.round(overpayment * 100),
        items: Object.fromEntries(account.ledger_items.map((item: any) => [item.product_id, {
          value: Number(item.manual_amount ?? item.quantity),
          adjustment: Number(item.balde_adjustment ?? 0),
          price: item.unit_price_snapshot === null ? null : Number(item.unit_price_snapshot),
        }])),
      };
    })
    .sort((a: LedgerRow, b: LedgerRow) => a.name.localeCompare(b.name));
  return { period, products: (products ?? []).filter((p: any) => isLedgerProductCode(p.code)), rows };
}
