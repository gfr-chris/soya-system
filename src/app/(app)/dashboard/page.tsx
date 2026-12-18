import { requireUser } from '@/lib/auth';
import { peso } from '@/lib/format';
import { dashboardSoyaSummary, loadDashboardAnalytics, loadDashboardSummary } from '@/features/dashboard/data';
import type { CSSProperties } from 'react';

export default async function Dashboard() {
  const { sb } = await requireUser();
  const [summary, analytics] = await Promise.all([
    loadDashboardSummary(sb),
    loadDashboardAnalytics(sb),
  ]);
  const low = summary.low_stock_names ?? [];
  const soyaSummary = dashboardSoyaSummary(summary);
  const maxPeriodValue = Math.max(
    1,
    ...analytics.periods.flatMap((item) => [item.sales, item.payments]),
  );
  const maxProductAmount = Math.max(1, ...analytics.products.map((item) => item.amount));
  const maxCustomerBalance = Math.max(1, ...analytics.topCustomers.map((item) => item.balance));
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
      <section className="analytics-grid">
        <article className="card analytics-panel analytics-trend">
          <div className="section-heading">
            <div><p className="eyebrow">PERFORMANCE</p><h2>Period sales &amp; collections</h2></div>
          </div>
          {analytics.periods.length > 0 ? (
            <div className="period-bars">
              {analytics.periods.map((item) => (
                <div className="period-bar-row" key={item.label}>
                  <div className="period-bar-label"><strong>{item.label}</strong><span>{peso(item.outstanding)} outstanding</span></div>
                  <div className="bar-pair">
                    <div className="bar-track" title={`Sales ${peso(item.sales)}`}>
                      <span className="bar bar-sales" style={{ width: `${Math.max(item.sales > 0 ? 4 : 0, item.sales / maxPeriodValue * 100)}%` }} />
                    </div>
                    <div className="bar-track" title={`Payments ${peso(item.payments)}`}>
                      <span className="bar bar-payments" style={{ width: `${Math.max(item.payments > 0 ? 4 : 0, item.payments / maxPeriodValue * 100)}%` }} />
                    </div>
                  </div>
                  <div className="period-values"><span>Sales {peso(item.sales)}</span><strong>Paid {peso(item.payments)}</strong></div>
                </div>
              ))}
            </div>
          ) : <p className="muted-copy">No period history is available yet.</p>}
          <div className="chart-legend"><span><i className="legend-sales" />Sales</span><span><i className="legend-payments" />Payments</span></div>
        </article>

        <article className="card analytics-panel">
          <div className="section-heading">
            <div><p className="eyebrow">COLLECTION</p><h2>Payment health</h2></div>
          </div>
          <div className="collection-ring" style={{ '--collection-rate': `${analytics.collectionRate * 3.6}deg` } as CSSProperties}>
            <div><strong>{analytics.collectionRate.toFixed(0)}%</strong><span>collected</span></div>
          </div>
          <div className="analytics-substats">
            <div><span>Average balance</span><strong>{peso(analytics.averageBalance)}</strong></div>
            <div><span>Customers with dues</span><strong>{analytics.dueCustomerCount}</strong></div>
          </div>
        </article>

        <article className="card analytics-panel">
          <div className="section-heading">
            <div><p className="eyebrow">SALES MIX</p><h2>Current product activity</h2></div>
          </div>
          {analytics.products.length > 0 ? (
            <div className="horizontal-bars">
              {analytics.products.map((item) => (
                <div className="horizontal-bar-row" key={item.name}>
                  <div><span>{item.name}</span><strong>{peso(item.amount)}</strong></div>
                  <div className="bar-track"><span className="bar bar-product" style={{ width: `${item.amount / maxProductAmount * 100}%` }} /></div>
                </div>
              ))}
            </div>
          ) : <p className="muted-copy">No product sales in the open period.</p>}
        </article>

        <article className="card analytics-panel">
          <div className="section-heading">
            <div><p className="eyebrow">OUTSTANDING</p><h2>Top customer balances</h2></div>
          </div>
          {analytics.topCustomers.length > 0 ? (
            <div className="horizontal-bars">
              {analytics.topCustomers.map((item) => (
                <div className="horizontal-bar-row" key={item.name}>
                  <div><span>{item.name}</span><strong>{peso(item.balance)}</strong></div>
                  <div className="bar-track"><span className="bar bar-customer" style={{ width: `${item.balance / maxCustomerBalance * 100}%` }} /></div>
                </div>
              ))}
            </div>
          ) : <p className="muted-copy">No outstanding customer balances.</p>}
        </article>
      </section>
    </div>
  );
}
