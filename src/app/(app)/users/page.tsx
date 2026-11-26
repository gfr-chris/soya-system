import { requireUser } from '@/lib/auth';

export default async function Users() {
  const { sb } = await requireUser('admin');
  const { data } = await sb.from('profiles').select('user_id,display_name,role,is_active').order('display_name');
  return (
    <div className="grid gap-3">
      <p className="text-sm opacity-70">Create users in Supabase Auth, then add their profile row (see README). Passwords never touch this app’s tables.</p>
      <table className="t"><tbody>{(data ?? []).map((u: any) => <tr key={u.user_id}><td>{u.display_name}</td><td>{u.role}</td><td>{u.is_active ? 'active' : 'inactive'}</td></tr>)}</tbody></table>
    </div>
  );
}
