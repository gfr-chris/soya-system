import { requireUser } from '@/lib/auth';
import { peso } from '@/lib/format';
import { dashboardSoyaSummary, loadDashboardSummary } from '@/features/dashboard/data';

export default async function Dashboard() {
  const { sb } = await requireUser();
  const summary = await loadDashboardSummary(sb);
  const low = summary.low_stock_names ?? [];
  const soyaSummary = dashboardSoyaSummary(summary);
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
