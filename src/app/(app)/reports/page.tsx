import { requireUser } from '@/lib/auth';
import { loadLedger } from '@/features/ledger/data';
import { computeAccount, currentCharges } from '@/lib/domain/ledger';
import { peso } from '@/lib/format';

export default async function Reports() {
  const { sb } = await requireUser('admin');
  const { period, products, rows } = await loadLedger(sb);
  return (
    <div>
      <h1 className="mb-2 font-bold">Balances — {period?.label ?? 'no open period'}</h1>
      <table className="t"><thead><tr><th>Customer</th><th>Previous</th><th>Charges</th><th>Paid</th><th>Balance</th></tr></thead>
        <tbody>{rows.map((r) => {
          const c = currentCharges(products.map((p: any) => { const v = r.items[p.id]?.value ?? 0; return p.pricing_mode === 'manual_amount' ? { mode: 'manual_amount' as const, amount: v } : { mode: 'unit_price' as const, quantity: v, unitPrice: r.items[p.id]?.price ?? 0 }; }));
          return <tr key={r.accountId}><td>{r.name}</td><td>{peso(r.opening)}</td><td>{peso(c)}</td><td>{peso(r.paid)}</td>
            <td>{peso(computeAccount({ previousBalance: r.opening, charges: c, payment: r.paid, markedAsChange: false }).newBalance)}</td></tr>;
        })}</tbody></table>
    </div>
  );
}
