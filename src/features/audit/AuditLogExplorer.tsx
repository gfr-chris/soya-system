'use client';

import { Fragment, useMemo, useState } from 'react';

export type AuditEntry = {
  id: string;
  whenLabel: string;
  actor: string;
  action: string;
  entityType: string;
  entityId: string | null;
  beforeJson: unknown;
  afterJson: unknown;
};

type Category = 'all' | 'ledger' | 'inventory' | 'customers' | 'periods' | 'settings' | 'expenses' | 'backup';

const ACTION_LABELS: Record<string, string> = {
  'ledger.save': 'Saved ledger entry',
  'ledger.batch_save': 'Saved ledger batch',
  'ledger.balde_adjustment': 'Adjusted Balde distribution',
  'ledger.opening_balance.update': 'Updated previous balance',
  'ledger.historical_save': 'Corrected historical ledger',
  'ledger.reprice_open_period': 'Repriced open-period lines',
  'stock.record': 'Recorded stock movement',
  'settings.formula': 'Updated Soya bean formula',
  'settings.prices': 'Updated product prices & thresholds',
  'product.settings': 'Updated product prices & thresholds',
  'expense.record': 'Recorded business expense',
  'expense.review': 'Marked period expenses reviewed',
  'expense.remove': 'Removed business expense',
  'backup.export': 'Exported full backup',
  'backup.restore': 'Restored full backup',
  'period.close': 'Closed period',
  'period.restore': 'Restored period snapshot',
  'customer.create': 'Added customer',
  'customers.bulk_create': 'Added customers in bulk',
  'customers.bulk_archive': 'Archived customers in bulk',
  'customer.status': 'Updated customer status',
};

function categorizeAction(action: string, entityType: string): Exclude<Category, 'all'> {
  const key = `${action} ${entityType}`.toLocaleLowerCase();
  if (key.includes('expense')) return 'expenses';
  if (key.includes('stock') || key.includes('inventory')) return 'inventory';
  if (key.includes('backup')) return 'backup';
  if (key.includes('customer') && !key.includes('period_account')) return 'customers';
  if (key.includes('period') && !key.includes('period_account') && !key.includes('ledger')) return 'periods';
  if (key.includes('setting') || key.includes('product') || key.includes('formula')) return 'settings';
  return 'ledger';
}

function humanizeAction(action: string): string {
  if (ACTION_LABELS[action]) return ACTION_LABELS[action];
  return action
    .replace(/[._-]+/g, ' ')
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function shortEntityId(id: string | null): string {
  if (!id) return '';
  return /^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(id) ? `${id.slice(0, 8)}…` : id;
}

function renderPayload(value: unknown) {
  if (value === null || value === undefined) return <span className="muted-copy">—</span>;
  if (typeof value === 'object' && !Array.isArray(value)) {
    const entries = Object.entries(value as Record<string, unknown>);
    if (entries.length === 0) return <span className="muted-copy">Empty</span>;
    return (
      <dl className="audit-kv-list">
        {entries.map(([k, v]) => (
          <div key={k} className="audit-kv-row">
            <dt>{k.replace(/_/g, ' ')}</dt>
            <dd>{typeof v === 'object' && v !== null ? JSON.stringify(v) : String(v ?? '—')}</dd>
          </div>
        ))}
      </dl>
    );
  }
  return <pre className="audit-json-pre">{JSON.stringify(value, null, 2)}</pre>;
}

const CATEGORIES: Array<{ id: Category; label: string }> = [
  { id: 'all', label: 'All' },
  { id: 'ledger', label: 'Ledger' },
  { id: 'inventory', label: 'Inventory' },
  { id: 'expenses', label: 'Expenses' },
  { id: 'customers', label: 'Customers' },
  { id: 'periods', label: 'Periods' },
  { id: 'settings', label: 'Settings' },
  { id: 'backup', label: 'Backup' },
];

export default function AuditLogExplorer({ entries }: { entries: AuditEntry[] }) {
  const [category, setCategory] = useState<Category>('all');
  const [search, setSearch] = useState('');
  const [expandedIds, setExpandedIds] = useState<Set<string>>(() => new Set());

  const enriched = useMemo(() => entries.map((entry) => ({
    ...entry,
    category: categorizeAction(entry.action, entry.entityType),
    label: humanizeAction(entry.action),
    hasDetails: entry.beforeJson !== null || entry.afterJson !== null,
  })), [entries]);

  const visibleEntries = useMemo(() => {
    const q = search.trim().toLocaleLowerCase();
    return enriched.filter((entry) => {
      if (category !== 'all' && entry.category !== category) return false;
      if (!q) return true;
      const haystack = `${entry.actor} ${entry.action} ${entry.label} ${entry.entityType} ${entry.entityId ?? ''}`.toLocaleLowerCase();
      return haystack.includes(q);
    });
  }, [enriched, category, search]);

  const toggleExpand = (id: string) => setExpandedIds((current) => {
    const next = new Set(current);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    return next;
  });

  return (
    <section className="card audit-card">
      <div className="list-toolbar">
        <div className="ledger-view-toggle audit-category-pills" role="group" aria-label="Filter audit category">
          {CATEGORIES.map((item) => (
            <button
              key={item.id}
              type="button"
              className={`btn sec${category === item.id ? ' is-selected' : ''}`}
              aria-pressed={category === item.id}
              onClick={() => setCategory(item.id)}
            >
              {item.label}
            </button>
          ))}
        </div>
        <label className="search-field audit-search">
          <span className="sr-only">Search audit events</span>
          <input
            className="inp"
            type="search"
            placeholder="Search user, action, or entity…"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
          />
        </label>
      </div>

      <div className="table-scroll">
        <table className="t audit-table">
          <thead>
            <tr>
              <th>When</th>
              <th>User</th>
              <th>Event</th>
              <th>Target</th>
              <th><span className="sr-only">Details</span></th>
            </tr>
          </thead>
          <tbody>
            {visibleEntries.map((entry) => {
              const expanded = expandedIds.has(entry.id);
              return (
                <Fragment key={entry.id}>
                  <tr className={expanded ? 'audit-row-expanded' : undefined}>
                    <td className="inventory-date">{entry.whenLabel}</td>
                    <td><strong>{entry.actor}</strong></td>
                    <td>
                      <div className="audit-event-cell">
                        <span className={`status-pill audit-cat-${entry.category}`}>{entry.category}</span>
                        <span>{entry.label}</span>
                      </div>
                    </td>
                    <td>
                      <span className="audit-entity-type">{entry.entityType.replace(/_/g, ' ')}</span>
                      {entry.entityId && (
                        <code className="audit-entity-id" title={entry.entityId}> {shortEntityId(entry.entityId)}</code>
                      )}
                    </td>
                    <td className="audit-action-col">
                      {entry.hasDetails ? (
                        <button
                          type="button"
                          className="btn sec inventory-quick-adjust-btn"
                          aria-expanded={expanded}
                          onClick={() => toggleExpand(entry.id)}
                        >
                          {expanded ? 'Hide' : 'Details'}
                        </button>
                      ) : <span className="muted-copy">—</span>}
                    </td>
                  </tr>
                  {expanded && (
                    <tr className="audit-details-row">
                      <td colSpan={5}>
                        <div className="audit-diff-grid">
                          <div className="audit-diff-pane">
                            <span className="eyebrow">BEFORE</span>
                            {renderPayload(entry.beforeJson)}
                          </div>
                          <div className="audit-diff-pane">
                            <span className="eyebrow">AFTER</span>
                            {renderPayload(entry.afterJson)}
                          </div>
                        </div>
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
            {visibleEntries.length === 0 && (
              <tr>
                <td colSpan={5} className="empty-state">No audit records match this filter.</td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </section>
  );
}
