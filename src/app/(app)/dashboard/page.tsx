import { requireUser } from '@/lib/auth';
import { peso } from '@/lib/format';

type DashboardSummary = {
  period_label: string;
  customer_count: number | string;
  outstanding: number | string;
  sago_total: number | string;
  balde_quantity: number | string;
  soya_multiplier: number | string;
  soya_adder: number | string;
  low_stock_names: string[] | null;
};

export default async function Dashboard() {
  const { sb } = await requireUser();
  const { data: periodId, error: periodError } = await sb.rpc('ensure_open_period');
  if (periodError) throw new Error(periodError.message);
  const { data: result, error: summaryError } = await sb.rpc('dashboard_summary', { p_period_id: periodId }).single();
  if (summaryError) throw new Error(summaryError.message);
  const summary = result as DashboardSummary | null;
  if (!summary) throw new Error('Dashboard summary is unavailable for the open period.');
  const low = summary.low_stock_names ?? [];
  const soyaSummary = Number(summary.balde_quantity ?? 0) * Number(summary.soya_multiplier) + Number(summary.soya_adder);
  const card = (t: string, v: string, tone = 'default') =>
    <article className={`metric-card metric-${tone}`}><span>{t}</span><strong>{v}</strong></article>;
  return (
    <div className="page-stack dashboard-page">
      <div className="page-heading">
        <div><p className="eyebrow">BUSINESS OVERVIEW</p><h1>Dashboard</h1></div>
      </div>
      <div className="dashboard-grid">
        {card('Open period', summary.period_label ?? 'None', 'period')}
        {card('Customers', String(summary.customer_count), 'customers')}
        {card('Outstanding balances', peso(Number(summary.outstanding)), 'outstanding')}
        {card('Sago total', peso(Number(summary.sago_total)), 'sales')}
        {card('Soya bean summary', String(soyaSummary), 'formula')}
        {card('Low / out of stock', low.length ? low.join(', ') : 'None', 'stock')}
      </div>
      {low.length > 0 && <section className="card stock-alert">
        <div><p className="eyebrow">ATTENTION</p><h2>Stock needs review</h2></div>
        <p>{low.join(', ')}</p>
      </section>}
    </div>
  );
}
