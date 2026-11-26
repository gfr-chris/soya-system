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
    const price = r.items[p.id]?.value === v ? r.items[p.id].price : Number(p.current_price);
    return sum + (p.pricing_mode === 'manual_amount' ? lineAmount({ mode: 'manual_amount', amount: v }) : lineAmount({ mode: 'unit_price', quantity: v, unitPrice: price ?? 0 }));
  }, 0) * 100) / 100;

  const save = (r: LedgerRow) => start(async () => {
    const x = d[r.accountId];
    const res = await saveEntry({ accountId: r.accountId, values: x.vals, payment: x.payment, markChange: x.mark });
    if (res.error) return setMsg(res.error);
    setMsg(`Saved ${r.name} at ${new Date().toLocaleTimeString()}`);
    setD((s) => { const n = { ...s }; delete n[r.accountId]; return n; });
    router.refresh();
  });

  return (
    <div>
      <p className="mb-2 text-sm">{dirty ? '● Unsaved changes' : '✓ All changes saved'} {msg && <span className="ml-3 opacity-80">{msg}</span>}</p>
      <div className="overflow-x-auto">
        <table className="t">
          <thead><tr>
            <th>Customer</th>{products.map((p) => <th key={p.id}>{p.name}</th>)}
            <th>Charges</th><th>Previous</th><th>Overall</th><th>Add payment</th><th>Overpayment</th><th>New balance</th><th />
          </tr></thead>
          <tbody>{rows.map((r) => {
            const x = d[r.accountId];
            const c = charges(r);
            const a = computeAccount({ previousBalance: r.opening, charges: c, payment: r.paid + (x?.payment ?? 0), markedAsChange: x?.mark ?? false });
            return (
              <tr key={r.accountId}>
                <td style={{ position: 'sticky', left: 0, background: '#0b1215' }}>{r.name}</td>
                {products.map((p) => (
                  <td key={p.id}><input className="inp" style={{ width: 80 }} type="number" min={0} inputMode="decimal"
                    step={p.code === 'balde' ? 0.25 : p.pricing_mode === 'manual_amount' ? 0.01 : 1}
                    aria-label={`${p.name} for ${r.name}`} value={val(r, p)}
                    onChange={(e) => edit(r, (s) => ({ ...s, vals: { ...s.vals, [p.id]: Number(e.target.value) || 0 } }))} /></td>
                ))}
                <td>{peso(c)}</td><td>{peso(r.opening)}</td><td>{peso(a.overallBalance)}</td>
                <td><input className="inp" style={{ width: 90 }} type="number" min={0} step={0.01} aria-label={`Payment for ${r.name}`}
                  value={x?.payment ?? 0} onChange={(e) => edit(r, (s) => ({ ...s, payment: Number(e.target.value) || 0 }))} /></td>
                <td>{a.potentialOverpayment > 0 && (x?.payment ?? 0) > 0
                  ? <button className="btn sec" onClick={() => edit(r, (s) => ({ ...s, mark: !s.mark }))}>
                      {x?.mark ? `✓ Change ${peso(a.recordedChange)}` : `Mark ${peso(a.potentialOverpayment)} as Change`}</button>
                  : a.unclassifiedOverpayment > 0 ? <span title="Unclassified">{peso(a.unclassifiedOverpayment)}?</span> : '—'}</td>
                <td>{peso(a.newBalance)}</td>
                <td><button className="btn" disabled={!x || pending} onClick={() => save(r)}>Save</button></td>
              </tr>);
          })}</tbody>
        </table>
      </div>
    </div>
  );
}
