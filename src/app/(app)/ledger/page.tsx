import { requireUser } from '@/lib/auth';
import { loadLedger } from '@/features/ledger/data';
import LedgerGrid from '@/features/ledger/LedgerGrid';
import Link from 'next/link';

export default async function Ledger() {
  const { sb, profile } = await requireUser();
  const admin = profile.role !== 'staff';
  const { period, products, rows } = await loadLedger(sb);
  if (!period) return <p>No open period. An admin must start one.</p>;
  return (
    <div className="page-stack">
      <div className="page-heading ledger-heading">
        <div><p className="eyebrow">CUSTOMER LEDGER</p><h1>Working Session <span>· {period.label}</span></h1></div>
        {admin && <div className="ledger-actions">
          <Link className="btn" href="/customers#customer-name">Add</Link>
          <Link className="btn sec" href="/customers?view=active">Remove</Link>
        </div>}
      </div>
      <LedgerGrid
        products={products}
        rows={rows}
        periodLabel={period.label}
      />
    </div>
  );
}
