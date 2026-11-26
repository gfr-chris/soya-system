import { requireUser } from '@/lib/auth';
import BackupRestore from '@/features/backup/BackupRestore';

export default async function Backup() {
  const { profile } = await requireUser('admin');
  return (
    <div className="page-stack">
      <div className="page-heading"><div><p className="eyebrow">DATA SAFETY</p><h1>Backup &amp; restore</h1></div></div>
      <section className="card backup-panel">
        <div>
          <h2>Create a full backup</h2>
          <p className="muted-copy">Download all operational data, history, product configuration, profile roles, and audit records. Authentication credentials are excluded.</p>
        </div>
        <a className="btn" href="/api/backup">Download full backup</a>
      </section>
      {profile.role === 'owner' && <BackupRestore />}
      {profile.role !== 'owner' && <p className="muted-copy">Only the Owner can restore a full backup.</p>}
    </div>
  );
}
