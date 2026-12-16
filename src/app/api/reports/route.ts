import { requireUser } from '@/lib/auth';
import { computeAccount, currentCharges } from '@/lib/domain/ledger';
import { toCsv } from '@/lib/csv';
import { loadLedger } from '@/features/ledger/data';

export async function GET() {
  const { sb } = await requireUser('admin');
  const { period, products, rows } = await loadLedger(sb);
  const reportRows = rows.map((row) => {
    const charges = currentCharges(products.map((product: any) => {
      const item = row.items[product.id];
      const value = (item?.value ?? 0) + (product.code === 'balde' ? item?.adjustment ?? 0 : 0);
      return product.pricing_mode === 'manual_amount'
        ? { mode: 'manual_amount' as const, amount: value }
        : { mode: 'unit_price' as const, quantity: value, unitPrice: item?.price ?? 0 };
    }));
    const account = computeAccount({
      previousBalance: row.opening,
      charges,
      payment: row.paid,
      markedAsChange: false,
    });
    return [row.name, row.opening, charges, row.paid, account.newBalance];
  });
  const csv = toCsv([
    ['Customer', 'Previous balance (PHP)', 'Charges (PHP)', 'Paid (PHP)', 'Balance (PHP)'],
    ...reportRows,
  ]);
  const periodSlug = String(period?.label ?? 'current-period')
    .normalize('NFKD')
    .replace(/[^\w-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48) || 'current-period';
  const date = new Date().toISOString().slice(0, 10);

  return new Response(csv, {
    headers: {
      'content-type': 'text/csv; charset=utf-8',
      'content-disposition': `attachment; filename="soya-balances-${periodSlug}-${date}.csv"`,
      'cache-control': 'no-store',
    },
  });
}
