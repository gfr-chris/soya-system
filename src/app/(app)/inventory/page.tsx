import { requireUser } from '@/lib/auth';
import { loadInventoryReport, formatStockQuantity, formatReorderPoint } from '@/features/inventory/data';
import { recordStock } from '@/features/admin/actions';
import StockAdjustmentForm from '@/features/inventory/StockAdjustmentForm';

const dateLabel = (value: string | null) => value
  ? new Intl.DateTimeFormat('en-PH', { year: 'numeric', month: 'short', day: 'numeric' }).format(new Date(value))
  : '—';

export default async function Inventory() {
  const { sb, profile } = await requireUser();
  const stock = await loadInventoryReport(sb);
  const restockCount = stock.filter((item: any) => item.status === 'low' || item.status === 'out').length;
  const uncountedCount = stock.filter((item: any) => item.count === null).length;

  return (
    <div className="page-stack inventory-page">
      <div className="page-heading">
        <div><p className="eyebrow">STOCK CONTROL</p><h1>Inventory</h1></div>
      </div>
      <p className="muted-copy inventory-intro">
        Stock updates from saved counts and adjustments. Customer orders are deducted when a period closes.
        Cup orders use 50 pieces per pack; Balde orders use 1 kg of soya beans per 1.5 distributed.
      </p>

      <section className="inventory-overview" aria-label="Inventory overview">
        <article className="inventory-stat"><span>Tracked items</span><strong>{stock.length}</strong><small>Products with stock counts</small></article>
        <article className={`inventory-stat ${restockCount ? 'inventory-stat-alert' : ''}`}>
          <span>Reorder attention</span><strong>{restockCount}</strong><small>At or below reorder point</small>
        </article>
        <article className="inventory-stat"><span>Awaiting count</span><strong>{uncountedCount}</strong><small>Opening count not recorded</small></article>
      </section>

      <section className="card inventory-report" aria-label="Inventory statistics">
        <div className="inventory-report-heading">
          <div><h2>Stock summary</h2><p className="muted-copy">Usage reflects the most recently closed period.</p></div>
        </div>
        <div className="table-scroll">
          <table className="t inventory-table">
            <thead><tr>
              <th>Item</th><th>On hand</th><th>Used last period</th><th>Reorder point</th><th>Status</th><th>Updated</th>
            </tr></thead>
            <tbody>{stock.map((item: any) => {
              const onHand = formatStockQuantity(item.code, item.count);
              const used = formatStockQuantity(item.code, item.usedLastPeriod);
              const status = item.count === null
                ? { label: 'Not counted', className: 'status-not-counted' }
                : item.status === 'out'
                  ? { label: 'Out of stock', className: 'status-out' }
                  : item.status === 'low'
                    ? { label: 'Low stock', className: 'status-low' }
                    : { label: 'In stock', className: 'status-ok' };
              return <tr key={item.id}>
                <td><strong>{item.name}</strong></td>
                <td><div className="inventory-quantity"><strong>{onHand.main}</strong>{onHand.detail && <small>{onHand.detail}</small>}</div></td>
                <td><div className="inventory-quantity"><strong>{used.main}</strong>{used.detail && <small>{used.detail}</small>}</div></td>
                <td>{formatReorderPoint(item.code, item.reorder_threshold)}</td>
                <td><span className={`status-pill ${status.className}`}>{status.label}</span></td>
                <td className="inventory-date">{dateLabel(item.last)}</td>
              </tr>;
            })}</tbody>
          </table>
        </div>
      </section>

      {profile.role !== 'staff' && <StockAdjustmentForm stock={stock} action={recordStock} />}
    </div>
  );
}
