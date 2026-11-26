import { requireUser } from '@/lib/auth';
import { addCustomer, setCustomerStatus } from '@/features/admin/actions';

export default async function Customers() {
  const { sb, profile } = await requireUser();
  const admin = profile.role !== 'staff';
  const { data } = await sb.from('customers').select('id,display_name,status').order('display_name');
  return (
    <div className="grid gap-4">
      {admin && <form action={addCustomer} className="flex gap-2"><input className="inp" name="name" placeholder="New customer" required /><button className="btn">Add</button></form>}
      <table className="t"><tbody>{(data ?? []).map((c: any) => (
        <tr key={c.id}><td>{c.display_name}</td><td>{c.status}</td>
          <td>{admin && <form action={setCustomerStatus}><input type="hidden" name="id" value={c.id} />
            <input type="hidden" name="status" value={c.status === 'active' ? 'archived' : 'active'} />
            <button className="btn sec">{c.status === 'active' ? 'Archive' : 'Restore'}</button></form>}</td></tr>))}</tbody></table>
    </div>
  );
}
