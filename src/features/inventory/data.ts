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
  const { data, error } = await sb.rpc('inventory_stock_summary');
  if (error) throw new Error(error.message);
  return (data ?? []).map((product: any) => {
    const count = product.stock_count === null ? null : Number(product.stock_count);
    return {
      id: product.product_id,
      code: product.code,
      name: product.name,
      reorder_threshold: product.reorder_threshold,
      count,
      last: product.last_movement,
      status: stockStatus(product.code, count, Number(product.reorder_threshold ?? 0)),
    };
  });
}
