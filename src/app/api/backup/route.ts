import { createHash } from 'crypto';
import { audit, requireUser } from '@/lib/auth';

const TABLES = ['customers', 'products', 'periods', 'customer_period_accounts', 'ledger_items', 'payments', 'inventory_movements', 'period_snapshots', 'app_settings', 'audit_logs'];

export async function GET() {
  const { sb, user } = await requireUser('admin');
  const data: Record<string, unknown[]> = {};
  for (const t of TABLES) { const { data: d, error } = await sb.from(t).select('*'); if (error) return new Response(error.message, { status: 500 }); data[t] = d ?? []; }
  const counts = Object.fromEntries(Object.entries(data).map(([k, v]) => [k, v.length]));
  const body = { app: 'soya-system', schemaVersion: 1, exportedAt: new Date().toISOString(), counts, data };
  const checksum = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  await audit(sb, user.id, 'backup.export', 'backup', null, null, counts);
  return new Response(JSON.stringify({ ...body, checksum }, null, 1), {
    headers: { 'content-type': 'application/json', 'content-disposition': `attachment; filename="soya-backup-${body.exportedAt.slice(0, 10)}.json"` } });
}
