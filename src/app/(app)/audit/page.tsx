import { requireUser } from '@/lib/auth';
import { formatPhilippineDateTime } from '@/lib/format';

export default async function Audit() {
  const { sb } = await requireUser('admin');
  const { data } = await sb.from('audit_logs').select('id,created_at,action,entity_type,entity_id,profiles(display_name)').order('id', { ascending: false }).limit(200);
  return (
      <div className="page-stack">
        <div className="page-heading"><div><p className="eyebrow">SYSTEM HISTORY</p><h1>Audit log</h1></div></div>
        <section className="table-scroll"><table className="t"><thead><tr><th>When</th><th>User</th><th>Action</th><th>Entity</th></tr></thead>
          <tbody>{(data ?? []).map((a: any) => <tr key={a.id}><td>{formatPhilippineDateTime(a.created_at)}</td><td>{a.profiles?.display_name ?? '—'}</td><td>{a.action}</td><td>{a.entity_type} {a.entity_id ?? ''}</td></tr>)}</tbody></table></section>
      </div>
  );
}
