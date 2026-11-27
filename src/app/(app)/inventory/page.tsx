import { requireUser } from '@/lib/auth';
import { loadStock } from '@/features/inventory/data';
import { recordStock } from '@/features/admin/actions';
import SubmitButton from '@/components/SubmitButton';

export default async function Inventory() {
  const { sb, profile } = await requireUser();
  const stock = await loadStock(sb);
  return (
    <div className="grid gap-4">
      <p className="text-sm opacity-70">Tracked items only. Counts change only when an admin saves them — sales never deduct stock.</p>
      <table className="t"><thead><tr><th>Item</th><th>Saved count</th><th>Threshold</th><th>Status</th><th>Last update</th></tr></thead>
        <tbody>{stock.map((s: any) => <tr key={s.id}><td>{s.name}</td><td>{s.count ?? '—'}</td><td>{s.reorder_threshold ?? '—'}</td><td>{s.status}</td><td>{s.last?.slice(0, 10) ?? '—'}</td></tr>)}</tbody></table>
      {profile.role !== 'staff' && (
        <form action={recordStock} className="card flex flex-wrap items-center gap-2">
          <select className="inp" name="product">{stock.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select className="inp" name="type"><option value="opening">Opening count</option><option value="manual_adjustment">Manual adjustment</option></select>
          <input className="inp" name="qty" type="number" step="0.01" placeholder="+/- quantity" required />
          <input className="inp" name="note" placeholder="Note" />
          <label className="text-sm"><input type="checkbox" name="confirm" required /> Confirm</label>
          <SubmitButton pendingText="Saving…">Save</SubmitButton>
        </form>)}
    </div>
  );
}
