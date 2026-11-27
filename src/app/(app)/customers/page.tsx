import { requireUser } from '@/lib/auth';
import { addCustomer } from '@/features/admin/actions';
import CustomerStatusForm from '@/features/admin/CustomerStatusForm';
import SubmitButton from '@/components/SubmitButton';

export default async function Customers({ searchParams }: { searchParams: Promise<{ q?: string; view?: string }> }) {
  const { sb, profile } = await requireUser();
  const admin = profile.role !== 'staff';
  const { q = '', view = 'active' } = await searchParams;
  const status = view === 'archived' ? 'archived' : 'active';
  let customersQuery = sb.from('customers').select('id,display_name,status,created_at').eq('status', status).order('display_name');
  if (q.trim()) customersQuery = customersQuery.ilike('display_name', `%${q.trim().replace(/[\\%_]/g, '\\$&')}%`);
  const { data, error } = await customersQuery;
  if (error) throw new Error(error.message);
  return (
    <div className="page-stack">
      <div className="page-heading"><div><p className="eyebrow">CUSTOMER DIRECTORY</p><h1>Customers</h1></div></div>
      {admin && <form action={addCustomer} className="card inline-form"><label htmlFor="customer-name">Add customer</label><input id="customer-name" className="inp" name="name" placeholder="Customer name" required maxLength={120} /><SubmitButton pendingText="Adding…">Add customer</SubmitButton></form>}
      <section className="card">
        <div className="list-toolbar">
          <div className="segmented">
            <a className={status === 'active' ? 'selected' : ''} href={`/customers?view=active${q ? `&q=${encodeURIComponent(q)}` : ''}`}>Active</a>
            <a className={status === 'archived' ? 'selected' : ''} href={`/customers?view=archived${q ? `&q=${encodeURIComponent(q)}` : ''}`}>Archived</a>
          </div>
          <form method="get" className="search-field">
            <input type="hidden" name="view" value={status} />
            <label className="sr-only" htmlFor="customer-search">Search customers</label>
            <input id="customer-search" className="inp" name="q" defaultValue={q} placeholder="Search customers…" />
            <button className="btn sec" type="submit">Search</button>
          </form>
        </div>
        <div className="table-scroll">
        <table className="t"><thead><tr><th>Customer</th><th>Status</th><th>Added</th><th>Action</th></tr></thead><tbody>{(data ?? []).map((c: any) => (
        <tr key={c.id}><td>{c.display_name}</td><td>{c.status}</td>
          <td>{new Date(c.created_at).toLocaleDateString('en-PH')}</td>
          <td>{admin && <CustomerStatusForm id={c.id} name={c.display_name} status={c.status} />}</td></tr>))}
          {(!data || data.length === 0) && <tr><td colSpan={4} className="empty-state">No {status} customers found.</td></tr>}
        </tbody></table></div>
      </section>
    </div>
  );
}
