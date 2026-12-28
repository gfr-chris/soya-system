import Link from 'next/link';
import { requireUser } from '@/lib/auth';
import { addCustomers } from '@/features/admin/actions';
import CustomerDirectoryTable from '@/features/admin/CustomerDirectoryTable';
import SubmitButton from '@/components/SubmitButton';

const shortDateFormatter = new Intl.DateTimeFormat('en-PH');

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
      {admin && <form action={addCustomers} className="card grid gap-2 bulk-customer-form">
        <label htmlFor="customer-name">Add one or more customers</label>
        <p className="muted-copy">Enter one name per line. Empty lines are ignored; up to 500 names can be added at once.</p>
        <textarea id="customer-name" className="inp" name="names" rows={4} required placeholder={'Customer name\nAnother customer'} />
        <SubmitButton pendingText="Adding customers…">Add customers</SubmitButton>
      </form>}
      <section className="card">
        <div className="list-toolbar">
          <div className="segmented">
            <Link className={status === 'active' ? 'selected' : ''} href={`/customers?view=active${q ? `&q=${encodeURIComponent(q)}` : ''}`}>Active</Link>
            <Link className={status === 'archived' ? 'selected' : ''} href={`/customers?view=archived${q ? `&q=${encodeURIComponent(q)}` : ''}`}>Archived</Link>
          </div>
          <form method="get" className="search-field">
            <input type="hidden" name="view" value={status} />
            <label className="sr-only" htmlFor="customer-search">Search customers</label>
            <input id="customer-search" className="inp" name="q" defaultValue={q} placeholder="Search customers…" />
            <button className="btn sec" type="submit">Search</button>
          </form>
        </div>
        <CustomerDirectoryTable
          customers={(data ?? []).map((customer: any) => ({
            ...customer,
            createdAtLabel: shortDateFormatter.format(new Date(customer.created_at)),
          }))}
          admin={admin}
          status={status}
        />
      </section>
    </div>
  );
}
