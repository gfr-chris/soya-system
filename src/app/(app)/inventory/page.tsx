import { requireUser } from '@/lib/auth';
import { formatPhilippineDateTime } from '@/lib/format';
import { loadInventoryReport, loadRecentInventoryMovements } from '@/features/inventory/data';
import { recordStock } from '@/features/admin/actions';
import InventorySummaryCard from '@/features/inventory/InventorySummaryCard';
import StockAdjustmentForm from '@/features/inventory/StockAdjustmentForm';

export default async function Inventory() {
  const { sb, profile } = await requireUser();
  const isAdmin = profile.role !== 'staff';
  const [stock, movements] = await Promise.all([
    loadInventoryReport(sb),
    loadRecentInventoryMovements(sb, 25),
  ]);
  const restockCount = stock.filter((item) => item.count !== null && (item.status === 'low' || item.status === 'out')).length;
  const uncountedCount = stock.filter((item) => item.count === null).length;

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

      <InventorySummaryCard stock={stock} canAdjust={isAdmin} />

      {isAdmin && <StockAdjustmentForm stock={stock} action={recordStock} />}

      <section className="card inventory-report" aria-label="Recent stock movements">
        <div className="inventory-report-heading">
          <div>
            <p className="eyebrow">ACTIVITY LOG</p>
            <h2>Recent stock movements</h2>
            <p className="muted-copy">Latest 25 opening counts and manual stock adjustments.</p>
          </div>
        </div>
        <div className="table-scroll">
          <table className="t inventory-table">
            <thead>
              <tr>
                <th>When</th>
                <th>Item</th>
                <th>Type</th>
                <th>Quantity</th>
                <th>Note</th>
                <th>Recorded by</th>
              </tr>
            </thead>
            <tbody>
              {movements.map((entry) => {
                const isOpening = entry.movementType === 'opening';
                const deltaTone = isOpening
                  ? ''
                  : entry.quantityDelta > 0
                    ? 'movement-positive'
                    : entry.quantityDelta < 0
                      ? 'movement-negative'
                      : '';
                return (
                  <tr key={entry.id}>
                    <td className="inventory-date">{formatPhilippineDateTime(entry.createdAt)}</td>
                    <td><strong>{entry.productName}</strong></td>
                    <td>
                      <span className={`status-pill ${isOpening ? 'status-ok' : ''}`}>
                        {isOpening ? 'Opening count' : 'Adjustment'}
                      </span>
                    </td>
                    <td>
                      <div className={`inventory-quantity ${deltaTone}`}>
                        <strong>{entry.formattedQuantity.main}</strong>
                        {entry.formattedQuantity.detail && <small>{entry.formattedQuantity.detail}</small>}
                      </div>
                    </td>
                    <td className="movement-note-cell">{entry.note || '—'}</td>
                    <td>{entry.recordedBy}</td>
                  </tr>
                );
              })}
              {movements.length === 0 && (
                <tr>
                  <td colSpan={6} className="empty-state">No stock counts or adjustments have been recorded yet.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>
    </div>
  );
}
