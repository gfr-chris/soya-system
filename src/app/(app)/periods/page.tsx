import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { formatPhilippineDateTime } from '@/lib/format';
import { closePeriod } from '@/features/admin/actions';
import RestorePeriodForm from '@/features/admin/RestorePeriodForm';
import LedgerGrid from '@/features/ledger/LedgerGrid';
import { loadHistoricalLedger } from '@/features/ledger/data';
import { peso } from '@/lib/format';
import SubmitButton from '@/components/SubmitButton';

export default async function Periods({ searchParams }: { searchParams: Promise<{ snapshot?: string }> }) {
  const { sb, profile } = await requireUser();
  const isAdmin = profile.role !== 'staff';
  const { snapshot: selectedId } = await searchParams;
  const validSnapshotId = selectedId && /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(selectedId);

  const openPeriodPromise = (async () => {
    const { error: ensureError } = await sb.rpc('ensure_open_period');
    if (ensureError) throw new Error(ensureError.message);
    return sb.from('periods').select('id,label').eq('status', 'open').maybeSingle();
  })();

  const [{ data: open, error: openError }, { data: snaps, error: snapshotsError }, { data: selected, error: selectedError }] = await Promise.all([
    openPeriodPromise,
    sb.from('period_snapshots').select('id,period_id,created_at,summary_totals').order('created_at', { ascending: false }),
    validSnapshotId
      ? sb.from('period_snapshots').select('id,period_id,created_at,summary_totals').eq('id', selectedId).maybeSingle()
      : Promise.resolve({ data: null, error: null }),
  ]);
  if (openError) throw new Error(openError.message);
  if (snapshotsError) throw new Error(snapshotsError.message);
  if (selectedError) throw new Error(selectedError.message);

  const latestSnapshotsByPeriod = new Map<string, any>();
  for (const snapshot of snaps ?? []) {
    if (!latestSnapshotsByPeriod.has(snapshot.period_id)) {
      latestSnapshotsByPeriod.set(snapshot.period_id, snapshot);
    }
  }
  const latestSnapshots = [...latestSnapshotsByPeriod.values()];
  const periodIds = [...new Set([...(snaps ?? []).map((snapshot: any) => snapshot.period_id), selected?.period_id].filter(Boolean))];
  const [{ data: historicalPeriods, error: periodsError }, candidateHistoricalLedger] = await Promise.all([
    periodIds.length
      ? sb.from('periods').select('id,label,status,ends_at').in('id', periodIds)
      : Promise.resolve({ data: [], error: null }),
    selected?.period_id
      ? loadHistoricalLedger(sb, selected.period_id).catch(() => null)
      : Promise.resolve(null),
  ]);
  if (periodsError) throw new Error(periodsError.message);
  const periodDetails = new Map((historicalPeriods ?? []).map((period: any) => [period.id, period]));
  const selectedPeriod = selected ? periodDetails.get(selected.period_id) : null;
  const latestSelectedSnapshot = selected
    ? latestSnapshotsByPeriod.get(selected.period_id) ?? selected
    : null;
  const historicalLedger = selected && selectedPeriod?.status === 'closed'
    ? candidateHistoricalLedger
    : null;
  const sourceLabel = selectedPeriod?.label ?? 'historical period';

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div><p className="eyebrow">PERIOD MANAGEMENT</p><h1>Periods &amp; history</h1></div>
      </div>
      {isAdmin && <form action={closePeriod} className="card period-close-card">
        <div>
          <h2>Close “{open?.label ?? 'No open period'}”</h2>
          <p className="muted-copy">Closing saves the current ledger and carries unpaid balances into a new period.</p>
        </div>
        <input className="inp" name="label" maxLength={120} placeholder="Next period label" disabled={!open} />
        <label className="check-line"><input type="checkbox" name="confirm" required disabled={!open} /> I reviewed the current period and want to close it</label>
        <SubmitButton disabled={!open} pendingText="Closing period…">Close period</SubmitButton>
      </form>}
      <section className="card">
        <div className="section-heading">
          <div><h2>Closed period history</h2><p className="muted-copy">Open a day to review or correct its ledger. Corrections update every later balance.</p></div>
        </div>
        <div className="table-scroll">
          <table className="t"><thead><tr><th>Closed</th><th>Period / day</th><th>Sales</th><th>Payments</th><th>Outstanding</th><th /></tr></thead>
            <tbody>{latestSnapshots.map((snapshot: any) => (
              <tr key={snapshot.id}>
                <td>{formatPhilippineDateTime(periodDetails.get(snapshot.period_id)?.ends_at ?? snapshot.created_at)}</td>
                <td>{periodDetails.get(snapshot.period_id)?.label ?? 'Period'}</td>
                <td>{peso(Number(snapshot.summary_totals?.sales ?? 0))}</td>
                <td>{peso(Number(snapshot.summary_totals?.payments ?? 0))}</td>
                <td>{peso(Number(snapshot.summary_totals?.outstanding ?? 0))}</td>
                <td><Link className="btn sec" href={`/periods?snapshot=${encodeURIComponent(snapshot.id)}#historical-ledger`}>Open ledger</Link></td>
              </tr>
            ))}
            {(!snaps || snaps.length === 0) && <tr><td colSpan={6} className="empty-state">No period snapshots yet.</td></tr>}</tbody>
          </table>
        </div>
      </section>
      {selected && (
        <section className="card page-stack" id="historical-ledger">
          <div className="section-heading">
            <div>
              <p className="eyebrow">HISTORICAL LEDGER</p>
              <h2>{sourceLabel}</h2>
              <p className="muted-copy">
                Closed {formatPhilippineDateTime(selectedPeriod?.ends_at ?? selected.created_at)}.
                {latestSelectedSnapshot && new Date(latestSelectedSnapshot.created_at).getTime() !== new Date(selected.created_at).getTime()
                  ? ` Latest correction saved ${formatPhilippineDateTime(latestSelectedSnapshot.created_at)}.`
                  : ''} Historical payment edits replace that day’s total; all saved corrections recalculate this day and carry the balance through later days.
              </p>
            </div>
            <Link className="btn sec" href="/periods">Close ledger</Link>
          </div>
          {historicalLedger ? (
            <LedgerGrid
              key={selected.period_id}
              mode="historical"
              periodId={selected.period_id}
              periodLabel={sourceLabel}
              products={historicalLedger.products}
              rows={historicalLedger.rows}
              formula={{ multiplier: 1, adder: 0 }}
              showFormula={false}
            />
          ) : <p className="form-message" role="alert">This period is no longer available for historical editing.</p>}
          {isAdmin && selectedPeriod?.status === 'closed' && (
            <RestorePeriodForm snapshotId={latestSelectedSnapshot?.id ?? selected.id} sourceLabel={sourceLabel} />
          )}
        </section>
      )}
    </div>
  );
}
