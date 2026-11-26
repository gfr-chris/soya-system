import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { closePeriod } from '@/features/admin/actions';
import RestorePeriodForm from '@/features/admin/RestorePeriodForm';
import { peso } from '@/lib/format';

export default async function Periods({ searchParams }: { searchParams: Promise<{ snapshot?: string }> }) {
  const { sb } = await requireUser('admin');
  const { error: ensureError } = await sb.rpc('ensure_open_period');
  if (ensureError) throw new Error(ensureError.message);
  const { snapshot: selectedId } = await searchParams;
  const [{ data: open, error: openError }, { data: snaps, error: snapshotsError }] = await Promise.all([
    sb.from('periods').select('id,label').eq('status', 'open').maybeSingle(),
    sb.from('period_snapshots').select('id,period_id,created_at,summary_totals').order('created_at', { ascending: false }),
  ]);
  if (openError) throw new Error(openError.message);
  if (snapshotsError) throw new Error(snapshotsError.message);
  const validSnapshotId = selectedId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(selectedId);
  const { data: selected, error: selectedError } = validSnapshotId
    ? await sb.from('period_snapshots').select('id,period_id,snapshot_data,summary_totals,created_at').eq('id', selectedId).maybeSingle()
    : { data: null, error: null };
  if (selectedError) throw new Error(selectedError.message);
  const periodIds = [...new Set([...(snaps ?? []).map((snapshot: any) => snapshot.period_id), selected?.period_id].filter(Boolean))];
  const { data: historicalPeriods, error: historicalPeriodsError } = periodIds.length
    ? await sb.from('periods').select('id,label,status').in('id', periodIds)
    : { data: [], error: null };
  if (historicalPeriodsError) throw new Error(historicalPeriodsError.message);
  const periodDetails = new Map((historicalPeriods ?? []).map((period: any) => [period.id, period]));
  const accounts: any[] = Array.isArray(selected?.snapshot_data?.accounts) ? selected.snapshot_data.accounts : [];
  const customerIds = [...new Set(accounts.map((account) => account.customer_id).filter(Boolean))];
  const { data: customerRows, error: customersError } = customerIds.length
    ? await sb.from('customers').select('id,display_name').in('id', customerIds)
    : { data: [], error: null };
  if (customersError) throw new Error(customersError.message);
  const customerNames = new Map((customerRows ?? []).map((customer: any) => [customer.id, customer.display_name]));
  const selectedData = selected?.snapshot_data ?? {};
  const selectedPeriod = selected ? periodDetails.get(selected.period_id) : null;
  const sourceLabel = selectedPeriod?.label ?? 'historical period';
  return (
    <div className="page-stack">
      <div className="page-heading"><div><p className="eyebrow">PERIOD MANAGEMENT</p><h1>Periods &amp; history</h1></div></div>
      <form action={closePeriod} className="card period-close-card">
        <div>
          <h2>Close “{open?.label ?? 'No open period'}”</h2>
          <p className="muted-copy">Period Closing is the only day-reset. It saves an immutable snapshot, carries unpaid balances forward, and preserves stock counts.</p>
        </div>
        <input className="inp" name="label" maxLength={120} placeholder="Next period label" disabled={!open} />
        <label className="check-line"><input type="checkbox" name="confirm" required disabled={!open} /> I reviewed the current period and want to close it</label>
        <button className="btn" disabled={!open}>Close period</button>
      </form>
      <section className="card">
        <div className="section-heading"><div><h2>Closed period history</h2><p className="muted-copy">Preview a saved snapshot before restoring it.</p></div></div>
        <div className="table-scroll">
          <table className="t"><thead><tr><th>Closed</th><th>Period</th><th>Sales</th><th>Payments</th><th>Outstanding</th><th /></tr></thead>
            <tbody>{(snaps ?? []).map((s: any) => <tr key={s.id}>
              <td>{new Date(s.created_at).toLocaleString('en-PH')}</td><td>{periodDetails.get(s.period_id)?.label ?? 'Period'}</td>
              <td>{peso(Number(s.summary_totals.sales ?? 0))}</td><td>{peso(Number(s.summary_totals.payments ?? 0))}</td><td>{peso(Number(s.summary_totals.outstanding ?? 0))}</td>
              <td><Link className="btn sec" href={`/periods?snapshot=${encodeURIComponent(s.id)}`}>Preview</Link></td>
            </tr>)}
            {(!snaps || snaps.length === 0) && <tr><td colSpan={6} className="empty-state">No period snapshots yet.</td></tr>}</tbody>
          </table>
        </div>
      </section>
      {selected && (
        <section className="card page-stack">
          <div className="section-heading">
            <div><p className="eyebrow">SNAPSHOT PREVIEW</p><h2>{sourceLabel}</h2><p className="muted-copy">Saved {new Date(selected.created_at).toLocaleString('en-PH')}</p></div>
            <Link className="btn sec" href="/periods">Close preview</Link>
          </div>
          <div className="stats-grid snapshot-stats">
            <div className="stat-card"><span>Customers</span><strong>{accounts.length}</strong></div>
            <div className="stat-card"><span>Sales</span><strong>{peso(Number(selected.summary_totals.sales ?? 0))}</strong></div>
            <div className="stat-card"><span>Payments</span><strong>{peso(Number(selected.summary_totals.payments ?? 0))}</strong></div>
            <div className="stat-card"><span>Outstanding</span><strong>{peso(Number(selected.summary_totals.outstanding ?? 0))}</strong></div>
            <div className="stat-card"><span>Ledger entries</span><strong>{Array.isArray(selectedData.ledger_items) ? selectedData.ledger_items.length : 0}</strong></div>
            <div className="stat-card"><span>Payments recorded</span><strong>{Array.isArray(selectedData.payments) ? selectedData.payments.length : 0}</strong></div>
          </div>
          <div className="table-scroll">
            <table className="t"><thead><tr><th>Customer</th><th>Previous balance</th><th>Closing balance</th></tr></thead>
              <tbody>{accounts.map((account) => <tr key={account.id}>
                <td>{customerNames.get(account.customer_id) ?? 'Customer no longer available'}</td>
                <td>{peso(Number(account.opening_balance ?? 0))}</td>
                <td>{peso(Number(account.closing_balance ?? 0))}</td>
              </tr>)}
              {accounts.length === 0 && <tr><td colSpan={3} className="empty-state">This snapshot has no customer accounts.</td></tr>}</tbody>
            </table>
          </div>
          {selectedPeriod?.status === 'closed' && <RestorePeriodForm snapshotId={selected.id} sourceLabel={sourceLabel} />}
        </section>
      )}
    </div>
  );
}
