import { loadStock } from '@/features/inventory/data';
import { loadLedger } from '@/features/ledger/data';
import { computeAccount, currentCharges, soyaBeanSummary } from '@/lib/domain/ledger';

export type DashboardSummary = {
  period_label: string;
  customer_count: number | string;
  outstanding: number | string;
  sago_total: number | string;
  balde_quantity: number | string;
  soya_multiplier: number | string;
  soya_adder: number | string;
  low_stock_names: string[] | null;
};

export async function loadDashboardSummary(sb: any): Promise<DashboardSummary> {
  const { data: periodId, error: periodError } = await sb.rpc('ensure_open_period');
  if (periodError) throw new Error(periodError.message);

  const { data: summary, error } = await sb.rpc('dashboard_summary', { p_period_id: periodId }).single();
  if (error && error.code !== 'PGRST202') throw new Error(error.message);
  if (!error) {
    if (!summary) throw new Error('Dashboard summary is unavailable for the open period.');
    return summary as DashboardSummary;
  }

  console.warn('Dashboard summary RPC is not installed; using compatibility queries. Apply migration 0012 to enable aggregation.');
  const [{ period, products, rows }, stock, { data: formula, error: formulaError }] = await Promise.all([
    loadLedger(sb),
    loadStock(sb),
    sb.from('app_settings').select('value_json').eq('key', 'soya_bean_formula').maybeSingle(),
  ]);
  if (formulaError) throw new Error(formulaError.message);

  const balde = products.find((product: any) => product.code === 'balde');
  const sago = products.find((product: any) => product.code === 'sago');
  let outstanding = 0;
  let sagoTotal = 0;
  const baldeQuantities: number[] = [];
  for (const row of rows) {
    const lines = products.map((product: any) => {
      const item = row.items[product.id];
      const value = (item?.value ?? 0) + (product.code === 'balde' ? item?.adjustment ?? 0 : 0);
      return product.pricing_mode === 'manual_amount'
        ? { mode: 'manual_amount' as const, amount: value }
        : { mode: 'unit_price' as const, quantity: value, unitPrice: row.items[product.id]?.price ?? 0 };
    });
    outstanding += computeAccount({
      previousBalance: row.opening,
      charges: currentCharges(lines),
      payment: row.paid,
      markedAsChange: false,
    }).newBalance;
    if (balde) {
      const item = row.items[balde.id];
      baldeQuantities.push((item?.value ?? 0) + (item?.adjustment ?? 0));
    }
    if (sago) sagoTotal += row.items[sago.id]?.value ?? 0;
  }
  const formulaValues = formula?.value_json ?? { multiplier: 1, adder: 0 };
  const lowStock = stock.filter((item: any) => item.status === 'low' || item.status === 'out');

  return {
    period_label: period?.label ?? 'None',
    customer_count: rows.length,
    outstanding,
    sago_total: sagoTotal,
    balde_quantity: baldeQuantities.reduce((total, quantity) => total + quantity, 0),
    soya_multiplier: Number(formulaValues.multiplier),
    soya_adder: Number(formulaValues.adder),
    low_stock_names: lowStock.map((item: any) => item.name),
  };
}

export function dashboardSoyaSummary(summary: DashboardSummary) {
  return soyaBeanSummary(
    [Number(summary.balde_quantity)],
    Number(summary.soya_multiplier),
    Number(summary.soya_adder),
  );
}
