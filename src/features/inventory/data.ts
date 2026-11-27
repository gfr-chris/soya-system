import { stockStatus } from '@/lib/domain/ledger';

type Movement = { product_id: string; quantity_delta: number | string; created_at: string };
type StockSummary = { count: number; last: string };

export function summarizeStockMovements(movements: Movement[]) {
  const summary = new Map<string, StockSummary>();
  for (const movement of movements) {
    const current = summary.get(movement.product_id);
    if (current) {
      current.count += Number(movement.quantity_delta);
      if (Date.parse(movement.created_at) > Date.parse(current.last)) current.last = movement.created_at;
    } else {
      summary.set(movement.product_id, {
        count: Number(movement.quantity_delta),
        last: movement.created_at,
      });
    }
  }
  return summary;
}

/** Stock comes only from saved opening/manual movements — never from customer sales. */
export async function loadStock(sb: any) {
  const [{ data: prods }, { data: mv }] = await Promise.all([
    sb.from('products').select('id,code,name,reorder_threshold').eq('stock_tracked', true).order('sort_order'),
    sb.from('inventory_movements').select('product_id,quantity_delta,created_at'),
  ]);
  const summaries = summarizeStockMovements(mv ?? []);
  return (prods ?? []).map((p: any) => {
    const movement = summaries.get(p.id);
    const count = movement?.count ?? null;
    return { ...p, count, last: movement?.last ?? null, status: stockStatus(p.code, count, Number(p.reorder_threshold ?? 0)) };
  });
}
