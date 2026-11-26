import { createHash } from 'node:crypto';
import { audit, requireUser } from '@/lib/auth';
import { BACKUP_TABLES, validateBackupPackage } from '@/lib/backup';

export async function GET() {
  const { sb, user } = await requireUser('admin');
  const data: Record<string, unknown[]> = {};
  await audit(sb, user.id, 'backup.export', 'backup', null);
  for (const t of BACKUP_TABLES) {
    const { data: d, error } = await sb.from(t).select('*');
    if (error) return Response.json({ error: error.message }, { status: 500 });
    data[t] = d ?? [];
  }
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const body = { app: 'soya-system', schemaVersion: 2, exportedAt: new Date().toISOString(), counts, data };
  const checksum = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return new Response(JSON.stringify({ ...body, checksum }, null, 1), {
    headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="soya-backup-${body.exportedAt.slice(0, 10)}.json"` } });
}

export async function POST(request: Request) {
  const action = request.headers.get('x-backup-action');
  if (action !== 'validate' && action !== 'restore') {
    return Response.json({ error: 'Choose validate or restore' }, { status: 400 });
  }
  const { sb } = await requireUser('owner');
  try {
    const raw: unknown = await request.json();
    const backup = validateBackupPackage(raw);
    if (action === 'validate') {
      return Response.json({ exportedAt: backup.exportedAt, counts: backup.counts });
    }
    if (request.headers.get('x-backup-confirm') !== 'confirmed') {
      return Response.json({ error: 'Explicit restore confirmation is required' }, { status: 400 });
    }
    const { data: restoredCounts, error } = await sb.rpc('restore_full_backup', {
      p_backup_data: backup.data,
      p_exported_at: backup.exportedAt,
    });
    if (error) return Response.json({ error: error.message }, { status: 422 });
    return Response.json({ exportedAt: backup.exportedAt, counts: restoredCounts });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'Backup request failed';
    return Response.json({ error: message }, { status: 400 });
  }
}
