import { requireUser } from '@/lib/auth';
import { loadLedger } from '@/features/ledger/data';
import { computeAccount, currentCharges } from '@/lib/domain/ledger';
import BalancesReportView, { type ReportBalanceRow } from '@/features/reports/BalancesReportView';

export default async function Reports() {
  const { sb } = await requireUser('admin');
  const { period, products, rows } = await loadLedger(sb);

  const reportRows: ReportBalanceRow[] = rows.map((r) => {
    const charges = currentCharges(products.map((p: any) => {
      const item = r.items[p.id];
      const v = (item?.value ?? 0) + (p.code === 'balde' ? item?.adjustment ?? 0 : 0);
      return p.pricing_mode === 'manual_amount'
        ? { mode: 'manual_amount' as const, amount: v }
        : { mode: 'unit_price' as const, quantity: v, unitPrice: item?.price ?? 0 };
    }));
    const { newBalance } = computeAccount({
      previousBalance: r.opening,
      charges,
      payment: r.paid,
      markedAsChange: false,
    });
    return {
      accountId: r.accountId,
      name: r.name,
      opening: r.opening,
      charges,
      paid: r.paid,
      balance: newBalance,
    };
  });

  return (
    <BalancesReportView
      periodLabel={period?.label ?? 'No open period'}
      rows={reportRows}
    />
  );
}
