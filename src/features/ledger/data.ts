export type LedgerRow = { accountId: string; name: string; opening: number; paid: number; items: Record<string, { value: number; price: number | null }> };

export async function loadLedger(sb: any) {
  const { data: periodId, error: ensureError } = await sb.rpc('ensure_open_period');
  if (ensureError) throw new Error(ensureError.message);
  const [{ data: period, error: periodError }, { data: products, error: productsError }, { data: accounts, error: accountsError }] = await Promise.all([
    sb.from('periods').select('*').eq('id', periodId).single(),
    sb.from('products').select('*').eq('active', true).order('sort_order'),
    sb.from('customer_period_accounts')
      .select('id,opening_balance,customers(display_name,status),ledger_items(product_id,quantity,manual_amount,unit_price_snapshot),payments(amount_received)')
      .eq('period_id', periodId),
  ]);
  if (periodError) throw new Error(periodError.message);
  if (productsError) throw new Error(productsError.message);
  if (accountsError) throw new Error(accountsError.message);
  const rows: LedgerRow[] = (accounts ?? [])
    .filter((a: any) => a.customers?.status === 'active')
    .map((a: any) => ({
      accountId: a.id, name: a.customers.display_name, opening: Number(a.opening_balance),
      paid: a.payments.reduce((s: number, p: any) => s + Number(p.amount_received), 0),
      items: Object.fromEntries(a.ledger_items.map((i: any) => [i.product_id, {
        value: Number(i.manual_amount ?? i.quantity), price: i.unit_price_snapshot === null ? null : Number(i.unit_price_snapshot) }])),
    }))
    .sort((a: LedgerRow, b: LedgerRow) => a.name.localeCompare(b.name));
  return { period, products: products ?? [], rows };
}
