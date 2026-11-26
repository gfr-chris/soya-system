import { requireUser } from '@/lib/auth';
import { closePeriod } from '@/features/admin/actions';
import { peso } from '@/lib/format';

export default async function Periods() {
  const { sb } = await requireUser('admin');
  const [{ data: open }, { data: snaps }] = await Promise.all([
    sb.from('periods').select('label').eq('status', 'open').maybeSingle(),
    sb.from('period_snapshots').select('id,created_at,summary_totals,periods(label)').order('created_at', { ascending: false }),
  ]);
  return (
    <div className="grid gap-4">
      <form action={closePeriod} className="card grid max-w-md gap-2">
        <h2 className="font-bold">Close “{open?.label ?? '—'}”</h2>
        <p className="text-sm opacity-70">Saves an immutable snapshot, carries unpaid balances forward, and starts a clean period. Nothing else resets data.</p>
        <input className="inp" name="label" placeholder="Next period label" />
        <label className="text-sm"><input type="checkbox" name="confirm" required /> I understand this closes the period</label>
        <button className="btn">Close period</button>
      </form>
      <table className="t"><thead><tr><th>Closed</th><th>Period</th><th>Sales</th><th>Payments</th><th>Outstanding</th></tr></thead>
        <tbody>{(snaps ?? []).map((s: any) => <tr key={s.id}><td>{s.created_at.slice(0, 10)}</td><td>{s.periods?.label}</td>
          <td>{peso(s.summary_totals.sales)}</td><td>{peso(s.summary_totals.payments)}</td><td>{peso(s.summary_totals.outstanding)}</td></tr>)}</tbody></table>
    </div>
  );
}
