'use client';
import { useEffect, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { computeAccount, lineAmount } from '@/lib/domain/ledger';
import { peso } from '@/lib/format';
import { saveEntry } from './actions';
import type { LedgerRow } from './data';

type P = { id: string; code: string; name: string; pricing_mode: 'unit_price' | 'manual_amount'; current_price: number | null };
type D = { vals: Record<string, number>; payment: number; mark: boolean };

export default function LedgerGrid({ products, rows }: { products: P[]; rows: LedgerRow[] }) {
  const [d, setD] = useState<Record<string, D>>({});
  const [msg, setMsg] = useState('');
  const [query, setQuery] = useState('');
  const [pending, start] = useTransition();
  const router = useRouter();
  const dirty = Object.keys(d).length > 0;

  useEffect(() => { // warn before leaving with unsaved edits
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const edit = (r: LedgerRow, f: (x: D) => D) => setD((s) => ({ ...s, [r.accountId]: f(s[r.accountId] ?? { vals: {}, payment: 0, mark: false }) }));
  const val = (r: LedgerRow, p: P) => d[r.accountId]?.vals[p.id] ?? r.items[p.id]?.value ?? 0;
  const charges = (r: LedgerRow) => Math.round(products.reduce((sum, p) => {
    const v = val(r, p);
    const price = r.items[p.id]?.price ?? Number(p.current_price);
    return sum + (p.pricing_mode === 'manual_amount' ? lineAmount({ mode: 'manual_amount', amount: v }) : lineAmount({ mode: 'unit_price', quantity: v, unitPrice: price ?? 0 }));
  }, 0) * 100) / 100;
  const visibleRows = rows.filter((r) => r.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const totalSales = rows.reduce((sum, r) => sum + charges(r), 0);
  const totalPayments = rows.reduce((sum, r) => sum + r.paid + (d[r.accountId]?.payment ?? 0), 0);
  const totalPrevious = rows.reduce((sum, r) => sum + r.opening, 0);
  const totalOutstanding = rows.reduce((sum, r) => {
    const x = d[r.accountId];
    return sum + computeAccount({
      previousBalance: r.opening,
      charges: charges(r),
      payment: r.paid + (x?.payment ?? 0),
      markedAsChange: x?.mark ?? false,
    }).newBalance;
  }, 0);
  const money = (amount: number) => peso(Math.round(amount * 100) / 100);

  const save = (r: LedgerRow) => start(async () => {
    const x = d[r.accountId];
    if (!x) return;
    const res = await saveEntry({ accountId: r.accountId, values: x.vals, payment: x.payment, markChange: x.mark });
    if (res.error) return setMsg(res.error);
    setMsg(`Saved ${r.name} at ${new Date().toLocaleTimeString()}`);
    setD((s) => { const n = { ...s }; delete n[r.accountId]; return n; });
    router.refresh();
  });

  return (
    <div className="ledger-page">
      <section className="stats-grid" aria-label="Period summary">
        <div className="stat-card"><span>Entries</span><strong>{rows.length}</strong></div>
        <div className="stat-card"><span>Current sales</span><strong>{money(totalSales)}</strong></div>
        <div className="stat-card"><span>Payments</span><strong>{money(totalPayments)}</strong></div>
        <div className="stat-card"><span>Outstanding</span><strong>{money(totalOutstanding)}</strong></div>
        <div className="stat-card"><span>Previous balance</span><strong>{money(totalPrevious)}</strong></div>
        <div className="stat-card"><span>Grand total</span><strong>{money(totalPrevious + totalSales)}</strong></div>
      </section>
      <div className="ledger-toolbar">
        <label className="search-field">
          <span className="sr-only">Filter customers</span>
          <input className="inp" type="search" placeholder="Filter by customer name…" value={query} onChange={(e) => setQuery(e.target.value)} />
        </label>
        <p className={`save-status${dirty ? ' is-dirty' : ''}`} role="status">
          {dirty ? '● Unsaved changes' : '✓ All changes saved'} {msg && <span>{msg}</span>}
        </p>
      </div>
      <div className="table-scroll">
        <table className="t">
          <thead><tr>
            <th>Customer</th>{products.map((p) => <th key={p.id}>{p.name}</th>)}
            <th>Charges</th><th>Previous</th><th>Overall</th><th>Add payment</th><th>Overpayment</th><th>New balance</th><th />
          </tr></thead>
          <tbody>{visibleRows.map((r) => {
            const x = d[r.accountId];
            const c = charges(r);
            const a = computeAccount({ previousBalance: r.opening, charges: c, payment: r.paid + (x?.payment ?? 0), markedAsChange: x?.mark ?? false });
            const paymentOverage = Math.max(a.potentialOverpayment - Math.max(r.paid - a.overallBalance, 0), 0);
            return (
              <tr key={r.accountId}>
                <td style={{ position: 'sticky', left: 0, background: '#0b1215' }}>{r.name}</td>
                {products.map((p) => (
                  <td key={p.id}><input className="inp" style={{ width: 80 }} type="number" min={0} inputMode="decimal"
                    step={p.code === 'balde' ? 0.25 : p.pricing_mode === 'manual_amount' ? 0.01 : 1}
                    aria-label={`${p.name} for ${r.name}`} value={val(r, p)}
                    onChange={(e) => edit(r, (s) => ({ ...s, vals: { ...s.vals, [p.id]: Number(e.target.value) || 0 } }))} /></td>
                ))}
                <td>{money(c)}</td><td>{money(r.opening)}</td><td>{money(a.overallBalance)}</td>
                <td><input className="inp" style={{ width: 90 }} type="number" min={0} step={0.01} aria-label={`Payment for ${r.name}`}
                  value={x?.payment ?? 0} onChange={(e) => edit(r, (s) => ({ ...s, payment: Number(e.target.value) || 0 }))} /></td>
                <td>{paymentOverage > 0 && (x?.payment ?? 0) > 0
                  ? <button className={`btn${x?.mark ? ' marked-change' : ' sec'}`} onClick={() => edit(r, (s) => ({ ...s, mark: !s.mark }))}>
                      {x?.mark ? `✓ Change ${money(paymentOverage)}` : `Mark ${money(paymentOverage)} as Change`}</button>
                  : a.unclassifiedOverpayment > 0 ? <span title="Unclassified overpayment">{money(a.unclassifiedOverpayment)} unclassified</span> : '—'}</td>
                <td className={a.newBalance > 0 ? 'balance-owed' : ''}>{money(a.newBalance)}</td>
                <td><button className="btn" disabled={!x || pending} onClick={() => save(r)}>Save</button></td>
              </tr>);
          })}{visibleRows.length === 0 && <tr><td colSpan={products.length + 8} className="empty-state">No customers match this search.</td></tr>}</tbody>
        </table>
      </div>
    </div>
  );
}
