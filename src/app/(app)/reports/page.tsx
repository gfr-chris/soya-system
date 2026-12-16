import { requireUser } from '@/lib/auth';
import { loadLedger } from '@/features/ledger/data';
import { computeAccount, currentCharges } from '@/lib/domain/ledger';
import { peso } from '@/lib/format';

export default async function Reports() {
  const { sb } = await requireUser('admin');
  const { period, products, rows } = await loadLedger(sb);
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div><p className="eyebrow">CURRENT POSITION</p><h1>Balances</h1></div>
        <div className="page-actions">
          <span className="period-chip">{period?.label ?? 'No open period'}</span>
          <a className="btn sec" href="/api/reports">Download CSV</a>
        </div>
      </div>
      <section className="table-scroll">
        <table className="t"><thead><tr><th>Customer</th><th>Previous</th><th>Charges</th><th>Paid</th><th>Balance</th></tr></thead>
          <tbody>{rows.map((r) => {
            const c = currentCharges(products.map((p: any) => {
              const item = r.items[p.id];
              const v = (item?.value ?? 0) + (p.code === 'balde' ? item?.adjustment ?? 0 : 0);
              return p.pricing_mode === 'manual_amount'
                ? { mode: 'manual_amount' as const, amount: v }
                : { mode: 'unit_price' as const, quantity: v, unitPrice: item?.price ?? 0 };
            }));
            return <tr key={r.accountId}><td>{r.name}</td><td>{peso(r.opening)}</td><td>{peso(c)}</td><td>{peso(r.paid)}</td>
              <td className={computeAccount({ previousBalance: r.opening, charges: c, payment: r.paid, markedAsChange: false }).newBalance > 0 ? 'balance-owed' : ''}>{peso(computeAccount({ previousBalance: r.opening, charges: c, payment: r.paid, markedAsChange: false }).newBalance)}</td></tr>;
          })}</tbody>
        </table>
      </section>
    </div>
  );
}
