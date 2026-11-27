import { requireUser } from '@/lib/auth';
import { loadLedger } from '@/features/ledger/data';
import LedgerGrid from '@/features/ledger/LedgerGrid';
import Link from 'next/link';

export default async function Ledger() {
  const { sb, profile } = await requireUser();
  const admin = profile.role !== 'staff';
  const [{ period, products, rows }, { data: formulaSetting, error }] = await Promise.all([
    loadLedger(sb),
    sb.from('app_settings').select('value_json').eq('key', 'soya_bean_formula').maybeSingle(),
  ]);
  if (error) throw new Error(error.message);
  if (!period) return <p>No open period. An admin must start one.</p>;
  const formula = formulaSetting?.value_json ?? { multiplier: 1, adder: 0 };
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
        formula={{ multiplier: Number(formula.multiplier), adder: Number(formula.adder) }}
        canEditFormula={profile.role === 'owner'}
      />
    </div>
  );
}
