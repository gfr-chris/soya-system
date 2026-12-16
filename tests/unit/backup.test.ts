import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { BACKUP_TABLES, validateBackupPackage } from '@/lib/backup';

function packageFor(data: Record<string, unknown[]> = Object.fromEntries(BACKUP_TABLES.map((table) => [table, []]))) {
  const counts = Object.fromEntries(BACKUP_TABLES.map((table) => [table, data[table].length]));
  const body = { app: 'soya-system', schemaVersion: 2, exportedAt: '2026-11-26T10:00:00.000Z', counts, data };
  const checksum = createHash('sha256').update(JSON.stringify(body)).digest('hex');
  return { ...body, checksum };
}

describe('full backup validation', () => {
  it('accepts a complete versioned backup with matching counts and checksum', () => {
    const backup = packageFor();
    expect(validateBackupPackage(backup).schemaVersion).toBe(2);
    expect(validateBackupPackage(backup).counts.audit_logs).toBe(0);
  });

  it('accepts the signed Balde adjustment field in ledger backups', () => {
    const data = Object.fromEntries(BACKUP_TABLES.map((table) => [table, [] as unknown[]]));
    data.ledger_items.push({ id: 'item', balde_adjustment: -0.25 });
    const backup = packageFor(data);
    expect(validateBackupPackage(backup).data.ledger_items[0].balde_adjustment).toBe(-0.25);
  });

  it('rejects altered data when its checksum no longer matches', () => {
    const backup = packageFor();
    backup.data.customers.push({ id: 'changed' });
    backup.counts.customers = 1;
    expect(() => validateBackupPackage(backup)).toThrow('checksum');
  });

  it('rejects unsupported legacy backup versions', () => {
    const backup = packageFor();
    backup.schemaVersion = 1;
    expect(() => validateBackupPackage(backup)).toThrow('Unsupported backup');
  });

  it('rejects credential fields in operational metadata', () => {
    const data = Object.fromEntries(BACKUP_TABLES.map((table) => [table, [] as unknown[]]));
    data.audit_logs.push({
      id: 1,
      actor_user_id: null,
      action: 'bad',
      entity_type: 'user',
      entity_id: null,
      before_json: { access_token: 'not allowed' },
      after_json: null,
      created_at: '2026-11-26T10:00:00.000Z',
    });
    expect(() => validateBackupPackage(packageFor(data))).toThrow('credential or secret');
  });
});
