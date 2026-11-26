import { stockStatus } from '@/lib/domain/ledger';

/** Stock comes only from saved opening/manual movements — never from customer sales. */
export async function loadStock(sb: any) {
  const [{ data: prods }, { data: mv }] = await Promise.all([
    sb.from('products').select('id,code,name,reorder_threshold').eq('stock_tracked', true).order('sort_order'),
    sb.from('inventory_movements').select('product_id,quantity_delta,created_at').order('created_at'),
  ]);
  return (prods ?? []).map((p: any) => {
    const m = (mv ?? []).filter((x: any) => x.product_id === p.id);
    const count = m.length ? m.reduce((s: number, x: any) => s + Number(x.quantity_delta), 0) : null;
    return { ...p, count, last: m.length ? m[m.length - 1].created_at : null, status: stockStatus(p.code, count, Number(p.reorder_threshold ?? 0)) };
  });
}
