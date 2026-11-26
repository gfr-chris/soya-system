import { requireUser } from '@/lib/auth';
import { loadLedger } from '@/features/ledger/data';
import LedgerGrid from '@/features/ledger/LedgerGrid';

export default async function Ledger() {
  const { sb } = await requireUser();
  const { period, products, rows } = await loadLedger(sb);
  if (!period) return <p>No open period. An admin must start one.</p>;
  return <><h1 className="mb-2 text-lg font-bold">Ledger — {period.label}</h1><LedgerGrid products={products} rows={rows} /></>;
}
