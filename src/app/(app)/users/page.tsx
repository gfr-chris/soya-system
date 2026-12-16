import { requireUser } from '@/lib/auth';

export default async function Users() {
  const { sb } = await requireUser('admin');
  const { data } = await sb.from('profiles').select('user_id,display_name,role,is_active').order('display_name');
  return (
    <div className="page-stack">
      <div className="page-heading"><div><p className="eyebrow">ACCESS CONTROL</p><h1>Users</h1></div></div>
      <p className="muted-copy">Create users in Supabase Auth, then add their profile row (see README). Passwords never touch this app’s tables.</p>
      <section className="table-scroll">
        <table className="t"><thead><tr><th>Name</th><th>Role</th><th>Status</th></tr></thead><tbody>{(data ?? []).map((u: any) => <tr key={u.user_id}><td>{u.display_name}</td><td><span className="role-chip">{u.role}</span></td><td><span className={`status-pill ${u.is_active ? 'status-healthy' : 'status-out'}`}>{u.is_active ? 'active' : 'inactive'}</span></td></tr>)}</tbody></table>
      </section>
    </div>
  );
}
