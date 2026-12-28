'use client';

import { useMemo, useState } from 'react';
import { formatReorderPoint, formatStockQuantity, type StockRow } from './data';

type FilterMode = 'all' | 'attention' | 'ok' | 'uncounted';

const shortDateFormatter = new Intl.DateTimeFormat('en-PH', {
  year: 'numeric',
  month: 'short',
  day: 'numeric',
});

const dateLabel = (value: string | null) => value ? shortDateFormatter.format(new Date(value)) : '—';

export default function InventorySummaryCard({ stock, canAdjust }: { stock: StockRow[]; canAdjust: boolean }) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [search, setSearch] = useState('');

  const counts = useMemo(() => {
    let attention = 0;
    let ok = 0;
    let uncounted = 0;
    for (const item of stock) {
      if (item.count === null) uncounted += 1;
      else if (item.status === 'low' || item.status === 'out') attention += 1;
      else ok += 1;
    }
    return { attention, ok, uncounted };
  }, [stock]);

  const visibleStock = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return stock.filter((item) => {
      if (q && !item.name.toLocaleLowerCase().includes(q)) return false;
      if (filter === 'attention') return item.count !== null && (item.status === 'low' || item.status === 'out');
      if (filter === 'ok') return item.count !== null && item.status === 'ok';
      if (filter === 'uncounted') return item.count === null;
      return true;
    });
  }, [stock, filter, search]);

  const jumpToAdjust = (item: StockRow) => {
    const movementType = item.count === null ? 'opening' : 'manual_adjustment';
    document.getElementById('record-stock')?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    window.dispatchEvent(
      new CustomEvent('soya:select-stock-product', { detail: { productId: item.id, movementType } }),
    );
  };

  return (
    <section className="card inventory-report" aria-label="Inventory statistics">
      <div className="inventory-report-heading">
        <div>
          <h2>Stock summary</h2>
          <p className="muted-copy">Usage reflects the most recently closed period.</p>
        </div>
        <div className="inventory-toolbar-controls">
          <div className="ledger-view-toggle" role="group" aria-label="Filter stock status">
            <button type="button" className={`btn sec${filter === 'all' ? ' is-selected' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
              All ({stock.length})
            </button>
            <button type="button" className={`btn sec${filter === 'attention' ? ' is-selected' : ''}`} aria-pressed={filter === 'attention'} onClick={() => setFilter('attention')}>
              Reorder ({counts.attention})
            </button>
            <button type="button" className={`btn sec${filter === 'ok' ? ' is-selected' : ''}`} aria-pressed={filter === 'ok'} onClick={() => setFilter('ok')}>
              In stock ({counts.ok})
            </button>
            <button type="button" className={`btn sec${filter === 'uncounted' ? ' is-selected' : ''}`} aria-pressed={filter === 'uncounted'} onClick={() => setFilter('uncounted')}>
              Uncounted ({counts.uncounted})
            </button>
          </div>
          <input
            className="inp inventory-search-input"
            type="search"
            aria-label="Search inventory items"
            placeholder="Filter items…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </div>
      </div>
      <div className="table-scroll">
        <table className="t inventory-table">
          <thead>
            <tr>
              <th>Item</th>
              <th>On hand</th>
              <th>Used last period</th>
              <th>Reorder point</th>
              <th>Status</th>
              <th>Updated</th>
              {canAdjust && <th><span className="sr-only">Quick action</span></th>}
            </tr>
          </thead>
          <tbody>
            {visibleStock.map((item) => {
              const onHand = formatStockQuantity(item.code, item.count);
              const used = formatStockQuantity(item.code, item.usedLastPeriod);
              const status = item.count === null
                ? { label: 'Not counted', className: 'status-not-counted' }
                : item.status === 'out'
                  ? { label: 'Out of stock', className: 'status-out' }
                  : item.status === 'low'
                    ? { label: 'Low stock', className: 'status-low' }
                    : { label: 'In stock', className: 'status-ok' };
              return (
                <tr key={item.id}>
                  <td><strong>{item.name}</strong></td>
                  <td><div className="inventory-quantity"><strong>{onHand.main}</strong>{onHand.detail && <small>{onHand.detail}</small>}</div></td>
                  <td><div className="inventory-quantity"><strong>{used.main}</strong>{used.detail && <small>{used.detail}</small>}</div></td>
                  <td>{formatReorderPoint(item.code, item.reorder_threshold)}</td>
                  <td><span className={`status-pill ${status.className}`}>{status.label}</span></td>
                  <td className="inventory-date">{dateLabel(item.last)}</td>
                  {canAdjust && (
                    <td>
                      <button type="button" className="btn sec inventory-quick-adjust-btn" onClick={() => jumpToAdjust(item)}>
                        {item.count === null ? 'Set count' : 'Adjust'}
                      </button>
                    </td>
                  )}
                </tr>
              );
            })}
            {visibleStock.length === 0 && (
              <tr>
                <td colSpan={canAdjust ? 7 : 6} className="empty-state">No inventory items match this filter.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
