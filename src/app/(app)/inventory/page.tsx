import { requireUser } from '@/lib/auth';
import { loadStock } from '@/features/inventory/data';
import { recordStock } from '@/features/admin/actions';
import SubmitButton from '@/components/SubmitButton';

export default async function Inventory() {
  const { sb, profile } = await requireUser();
  const stock = await loadStock(sb);
  return (
    <div className="page-stack">
      <div className="page-heading">
        <div><p className="eyebrow">STOCK CONTROL</p><h1>Inventory</h1></div>
      </div>
      <p className="muted-copy">Counts change only when an admin saves them — sales never deduct stock.</p>
      <section className="table-scroll">
        <table className="t"><thead><tr><th>Item</th><th>Saved count</th><th>Threshold</th><th>Status</th><th>Last update</th></tr></thead>
          <tbody>{stock.map((s: any) => <tr key={s.id}><td>{s.name}</td><td>{s.count ?? '—'}</td><td>{s.reorder_threshold ?? '—'}</td><td><span className={`status-pill status-${s.status}`}>{s.status}</span></td><td>{s.last?.slice(0, 10) ?? '—'}</td></tr>)}</tbody>
        </table>
      </section>
      {profile.role !== 'staff' && (
        <form action={recordStock} className="card inventory-adjustment">
          <div><h2>Adjust stock</h2><p className="muted-copy">Record an opening count or a manual adjustment.</p></div>
          <div className="inventory-form-grid">
          <select className="inp" name="product">{stock.map((s: any) => <option key={s.id} value={s.id}>{s.name}</option>)}</select>
          <select className="inp" name="type"><option value="opening">Opening count</option><option value="manual_adjustment">Manual adjustment</option></select>
          <input className="inp" name="qty" type="number" step="0.01" placeholder="+/- quantity" required />
          <input className="inp" name="note" placeholder="Note" />
          </div>
          <div className="inventory-submit"><label className="check-line"><input type="checkbox" name="confirm" required /> Confirm adjustment</label>
          <SubmitButton pendingText="Saving…">Save</SubmitButton>
          </div>
        </form>)}
    </div>
  );
}
