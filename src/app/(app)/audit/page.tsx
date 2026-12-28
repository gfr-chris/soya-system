import { requireUser } from '@/lib/auth';
import { formatPhilippineDateTime } from '@/lib/format';
import AuditLogExplorer, { type AuditEntry } from '@/features/audit/AuditLogExplorer';

export default async function Audit() {
  const { sb } = await requireUser('admin');
  const { data, error } = await sb
    .from('audit_logs')
    .select('id,created_at,action,entity_type,entity_id,before_json,after_json,profiles(display_name)')
    .order('id', { ascending: false })
    .limit(250);
  if (error) throw new Error(error.message);

  const entries: AuditEntry[] = (data ?? []).map((a: any) => {
    const profileRel = Array.isArray(a.profiles) ? a.profiles[0] : a.profiles;
    return {
      id: String(a.id),
      whenLabel: formatPhilippineDateTime(a.created_at),
      actor: profileRel?.display_name ?? '—',
      action: String(a.action),
      entityType: String(a.entity_type),
      entityId: a.entity_id ? String(a.entity_id) : null,
      beforeJson: a.before_json ?? null,
      afterJson: a.after_json ?? null,
    };
  });

  return (
    <div className="page-stack">
      <div className="page-heading">
        <div>
          <p className="eyebrow">SYSTEM HISTORY</p>
          <h1>Audit log</h1>
        </div>
        <span className="period-chip">{entries.length} recent events</span>
      </div>
      <AuditLogExplorer entries={entries} />
    </div>
  );
}
