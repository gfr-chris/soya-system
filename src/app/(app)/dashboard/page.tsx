import { requireUser } from '@/lib/auth';
import { peso } from '@/lib/format';
import { dashboardSoyaSummary, loadDashboardAnalytics, loadDashboardSummary } from '@/features/dashboard/data';
import ExpenseManager from '@/features/dashboard/ExpenseManager';
import type { ForecastHorizon, ForecastRange } from '@/features/dashboard/forecast';
import type { CSSProperties } from 'react';

const manilaIsoDateFormatter = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'Asia/Manila',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function formatRange(range: ForecastRange) {
  return `${peso(range.low)} – ${peso(range.high)}`;
}

function ForecastHorizonCard({ title, horizon }: { title: string; horizon: ForecastHorizon }) {
  const profitNegative = horizon.profit !== null && horizon.profit.estimate < 0;
  return (
    <div className="forecast-horizon-card">
      <h3>{title}</h3>
      <div className="forecast-metrics-grid">
        <div className="forecast-metric">
          <span>Projected sales</span>
          <strong>{peso(horizon.sales.estimate)}</strong>
          <small>Range {formatRange(horizon.sales)}</small>
        </div>
        <div className="forecast-metric">
          <span>Projected collections</span>
          <strong className="forecast-positive">{peso(horizon.collections.estimate)}</strong>
          <small>Range {formatRange(horizon.collections)}</small>
        </div>
        <div className="forecast-metric">
          <span>Projected expenses</span>
          <strong>{horizon.expenses ? peso(horizon.expenses.estimate) : '—'}</strong>
          <small>{horizon.expenses ? `Range ${formatRange(horizon.expenses)}` : 'Mark period expenses complete to project'}</small>
        </div>
        <div className="forecast-metric">
          <span>Estimated net profit</span>
          <strong className={horizon.profit ? (profitNegative ? 'forecast-negative' : 'forecast-positive') : ''}>
            {horizon.profit ? peso(horizon.profit.estimate) : '—'}
          </strong>
          <small>{horizon.profit ? `Range ${formatRange(horizon.profit)}` : 'Requires reviewed expense history'}</small>
        </div>
      </div>
    </div>
  );
}

export default async function Dashboard() {
  const { sb, profile } = await requireUser();
  const isAdmin = profile.role !== 'staff';
  const [summary, analytics] = await Promise.all([
    loadDashboardSummary(sb),
    loadDashboardAnalytics(sb, isAdmin),
  ]);
  const low = summary.low_stock_names ?? [];
  const soyaSummary = dashboardSoyaSummary(summary);
  const maxPeriodValue = Math.max(
    1,
    ...analytics.periods.flatMap((item) => [item.sales, item.payments]),
  );
  const maxProductAmount = Math.max(1, ...analytics.products.map((item) => item.amount));
  const maxCustomerBalance = Math.max(1, ...analytics.topCustomers.map((item) => item.balance));
  const today = manilaIsoDateFormatter.format(new Date());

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

        <article className="card analytics-panel analytics-trend forecast-panel">
          <div className="section-heading">
            <div>
              <p className="eyebrow">FINANCIAL OUTLOOK</p>
              <h2>4-week &amp; 6-week forecast</h2>
              <p className="muted-copy">Recency-weighted run-rate projection from closed period snapshots and reviewed expenses.</p>
            </div>
            {analytics.forecast && (
              <div className="forecast-badges">
                <span className="status-pill status-ok">
                  {analytics.forecast.confidence} · {analytics.forecast.periodsUsed} {analytics.forecast.periodsUsed === 1 ? 'period' : 'periods'}
                </span>
                {analytics.forecast.expenseConfidence && (
                  <span className="status-pill">
                    {analytics.forecast.expenseConfidence} ({analytics.forecast.expensePeriodsUsed})
                  </span>
                )}
              </div>
            )}
          </div>
          {analytics.forecast ? (
            <div className="forecast-horizons">
              <ForecastHorizonCard title="Next 4 weeks" horizon={analytics.forecast.fourWeeks} />
              <ForecastHorizonCard title="Next 6 weeks" horizon={analytics.forecast.sixWeeks} />
            </div>
          ) : (
            <p className="muted-copy">Close at least one period to unlock 4-week and 6-week sales, collection, and profit projections.</p>
          )}
        </article>
      </section>

      {isAdmin && (
        analytics.expenseTrackingReady && analytics.currentPeriodId ? (
          <ExpenseManager
            periodId={analytics.currentPeriodId}
            periodLabel={analytics.currentPeriodLabel}
            expenses={analytics.expenseEntries}
            total={analytics.currentPeriodExpenseTotal}
            today={today}
            reviewedAt={analytics.currentExpensesReviewedAt}
          />
        ) : !analytics.expenseTrackingReady ? (
          <section className="card">
            <p className="eyebrow">COSTS &amp; PROFIT</p>
            <h2>Expense tracking database migration pending</h2>
            <p className="muted-copy">
              Apply <code>supabase/migrations/0017_business_expenses.sql</code> in your Supabase SQL Editor to record open-period expenses and include net profit in the forecast.
            </p>
          </section>
        ) : null
      )}
    </div>
  );
}
