import { requireUser } from '@/lib/auth';
import { loadLedger } from '@/features/ledger/data';
import { loadStock } from '@/features/inventory/data';
import { computeAccount, currentCharges, soyaBeanSummary } from '@/lib/domain/ledger';
import { peso } from '@/lib/format';

export default async function Dashboard() {
  const { sb } = await requireUser();
  const [{ period, products, rows }, stock, { data: f }] = await Promise.all([
    loadLedger(sb), loadStock(sb), sb.from('app_settings').select('value_json').eq('key', 'soya_bean_formula').maybeSingle(),
  ]);
  const balde = products.find((p: any) => p.code === 'balde');
  const sago = products.find((p: any) => p.code === 'sago');
  let outstanding = 0, balde_qty: number[] = [], sagoTotal = 0;
  for (const r of rows) {
    const lines = products.map((p: any) => { const v = r.items[p.id]?.value ?? 0; return p.pricing_mode === 'manual_amount' ? { mode: 'manual_amount' as const, amount: v } : { mode: 'unit_price' as const, quantity: v, unitPrice: r.items[p.id]?.price ?? 0 }; });
    outstanding += computeAccount({ previousBalance: r.opening, charges: currentCharges(lines), payment: r.paid, markedAsChange: false }).newBalance;
    if (balde) balde_qty.push(r.items[balde.id]?.value ?? 0);
    if (sago) sagoTotal += r.items[sago.id]?.value ?? 0;
  }
  const fm = f?.value_json ?? { multiplier: 1, adder: 0 };
  const low = stock.filter((s: any) => s.status === 'low' || s.status === 'out');
  const card = (t: string, v: string, tone = 'default') =>
    <article className={`metric-card metric-${tone}`}><span>{t}</span><strong>{v}</strong></article>;
  return (
    <div className="page-stack dashboard-page">
      <div className="page-heading">
        <div><p className="eyebrow">BUSINESS OVERVIEW</p><h1>Dashboard</h1></div>
      </div>
      <div className="dashboard-grid">
        {card('Open period', period?.label ?? 'None', 'period')}
        {card('Customers', String(rows.length), 'customers')}
        {card('Outstanding balances', peso(outstanding), 'outstanding')}
        {card('Sago total', peso(sagoTotal), 'sales')}
        {card('Soya bean summary', String(soyaBeanSummary(balde_qty, Number(fm.multiplier), Number(fm.adder))), 'formula')}
        {card('Low / out of stock', low.length ? low.map((s: any) => s.name).join(', ') : 'None', 'stock')}
      </div>
      {low.length > 0 && <section className="card stock-alert">
        <div><p className="eyebrow">ATTENTION</p><h2>Stock needs review</h2></div>
        <p>{low.map((s: any) => s.name).join(', ')}</p>
      </section>}
    </div>
  );
}
