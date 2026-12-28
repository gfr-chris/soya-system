'use client';

import { useMemo, useState } from 'react';
import { peso } from '@/lib/format';

export type ReportBalanceRow = {
  accountId: string;
  name: string;
  opening: number;
  charges: number;
  paid: number;
  balance: number;
};

type FilterMode = 'all' | 'due' | 'settled';
type SortMode = 'name' | 'balance_desc' | 'balance_asc' | 'charges_desc';

export default function BalancesReportView({
  periodLabel,
  rows,
}: {
  periodLabel: string;
  rows: ReportBalanceRow[];
}) {
  const [filter, setFilter] = useState<FilterMode>('all');
  const [sort, setSort] = useState<SortMode>('balance_desc');
  const [query, setQuery] = useState('');

  const dueCount = useMemo(() => rows.filter((r) => r.balance > 0).length, [rows]);
  const settledCount = rows.length - dueCount;

  const visibleRows = useMemo(() => {
    const q = query.trim().toLocaleLowerCase();
    const filtered = rows.filter((row) => {
      if (q && !row.name.toLocaleLowerCase().includes(q)) return false;
      if (filter === 'due') return row.balance > 0;
      if (filter === 'settled') return row.balance <= 0;
      return true;
    });
    return [...filtered].sort((a, b) => {
      if (sort === 'balance_desc') return b.balance - a.balance || a.name.localeCompare(b.name);
      if (sort === 'balance_asc') return a.balance - b.balance || a.name.localeCompare(b.name);
      if (sort === 'charges_desc') return b.charges - a.charges || a.name.localeCompare(b.name);
      return a.name.localeCompare(b.name);
    });
  }, [rows, filter, sort, query]);

  const totals = useMemo(() => visibleRows.reduce((acc, row) => {
    acc.opening += row.opening;
    acc.charges += row.charges;
    acc.paid += row.paid;
    acc.balance += row.balance;
    return acc;
  }, { opening: 0, charges: 0, paid: 0, balance: 0 }), [visibleRows]);

  return (
    <div className="page-stack reports-page">
      <div className="page-heading">
        <div>
          <p className="eyebrow">CURRENT POSITION</p>
          <h1>Balances</h1>
        </div>
        <div className="page-actions">
          <span className="period-chip">{periodLabel}</span>
          <button type="button" className="btn sec no-print" onClick={() => window.print()}>
            Print sheet
          </button>
          <a className="btn no-print" href="/api/reports">Download CSV</a>
        </div>
      </div>

      <section className="ledger-stats" aria-label="Balances summary">
        <div><span>Customers shown</span><strong>{visibleRows.length} / {rows.length}</strong></div>
        <div><span>Charges</span><strong>{peso(totals.charges)}</strong></div>
        <div><span>Paid</span><strong>{peso(totals.paid)}</strong></div>
        <div><span>Total due</span><strong>{peso(totals.balance)}</strong></div>
        <div><span>Previous total</span><strong>{peso(totals.opening)}</strong></div>
        <div><span>With dues</span><strong>{dueCount}</strong></div>
      </section>

      <section className="card reports-card">
        <div className="list-toolbar no-print">
          <div className="ledger-filter-controls">
            <div className="ledger-view-toggle" role="group" aria-label="Filter balances">
              <button type="button" className={`btn sec${filter === 'all' ? ' is-selected' : ''}`} aria-pressed={filter === 'all'} onClick={() => setFilter('all')}>
                All ({rows.length})
              </button>
              <button type="button" className={`btn sec${filter === 'due' ? ' is-selected' : ''}`} aria-pressed={filter === 'due'} onClick={() => setFilter('due')}>
                Balances due ({dueCount})
              </button>
              <button type="button" className={`btn sec${filter === 'settled' ? ' is-selected' : ''}`} aria-pressed={filter === 'settled'} onClick={() => setFilter('settled')}>
                Settled ({settledCount})
              </button>
            </div>
            <label className="ledger-sort-control">
              <span>Sort</span>
              <select className="inp" value={sort} onChange={(event) => setSort(event.target.value as SortMode)}>
                <option value="balance_desc">Balance: highest first</option>
                <option value="balance_asc">Balance: lowest first</option>
                <option value="charges_desc">Charges: highest first</option>
                <option value="name">Customer A–Z</option>
              </select>
            </label>
          </div>
          <label className="search-field reports-search">
            <span className="sr-only">Search customer balances</span>
            <input
              className="inp"
              type="search"
              placeholder="Search customer…"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </label>
        </div>

        <div className="table-scroll">
          <table className="t reports-table">
            <thead>
              <tr>
                <th>Customer</th>
                <th className="num-col">Previous</th>
                <th className="num-col">Charges</th>
                <th className="num-col">Paid</th>
                <th className="num-col">Balance</th>
              </tr>
            </thead>
            <tbody>
              {visibleRows.map((row) => (
                <tr key={row.accountId}>
                  <td>{row.name}</td>
                  <td className="num-col">{peso(row.opening)}</td>
                  <td className="num-col">{peso(row.charges)}</td>
                  <td className="num-col">{peso(row.paid)}</td>
                  <td className={`num-col${row.balance > 0 ? ' balance-owed' : ''}`}>{peso(row.balance)}</td>
                </tr>
              ))}
              {visibleRows.length === 0 && (
                <tr>
                  <td colSpan={5} className="empty-state">No customers match this balance filter.</td>
                </tr>
              )}
            </tbody>
            {visibleRows.length > 0 && (
              <tfoot>
                <tr className="reports-totals-row">
                  <td>Total ({visibleRows.length} {visibleRows.length === 1 ? 'customer' : 'customers'})</td>
                  <td className="num-col">{peso(totals.opening)}</td>
                  <td className="num-col">{peso(totals.charges)}</td>
                  <td className="num-col">{peso(totals.paid)}</td>
                  <td className={`num-col${totals.balance > 0 ? ' balance-owed' : ''}`}>{peso(totals.balance)}</td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </section>
    </div>
  );
}
