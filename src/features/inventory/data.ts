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
  if (error && error.code !== 'PGRST202') throw new Error(error.message);
  if (error) {
    console.warn('Inventory summary RPC is not installed; using the compatibility query. Apply migration 0012 to enable aggregation.');
    const [{ data: products, error: productsError }, { data: movements, error: movementsError }] = await Promise.all([
      sb.from('products').select('id,code,name,reorder_threshold').eq('stock_tracked', true).order('sort_order'),
      sb.from('inventory_movements').select('product_id,quantity_delta,created_at'),
    ]);
    if (productsError) throw new Error(productsError.message);
    if (movementsError) throw new Error(movementsError.message);
    const summaries = summarizeStockMovements(movements ?? []);
    return (products ?? []).map((product: any) => {
      const movement = summaries.get(product.id);
      const count = movement?.count ?? null;
      return {
        ...product,
        count,
        last: movement?.last ?? null,
        status: stockStatus(product.code, count, Number(product.reorder_threshold ?? 0)),
      };
    });
  }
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
