'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { BACKUP_TABLES } from '@/lib/backup';
import LoadingSpinner from '@/components/LoadingSpinner';

type Preview = {
  exportedAt: string;
  counts: Record<(typeof BACKUP_TABLES)[number], number>;
  json: string;
  fileName: string;
};
type BusyAction = 'validate' | 'restore' | null;

function isApiResult(value: unknown): value is { error?: string; exportedAt?: string; counts?: Preview['counts'] } {
  return typeof value === 'object' && value !== null;
}

export default function BackupRestore() {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<Preview | null>(null);
  const [typedConfirmation, setTypedConfirmation] = useState('');
  const [message, setMessage] = useState('');
  const [isPending, setIsPending] = useState(false);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const router = useRouter();

  const validate = async () => {
    if (!file) return;
    setMessage('');
    setPreview(null);
    setIsPending(true);
    setBusyAction('validate');
    try {
      const json = await file.text();
      const response = await fetch('/api/backup', {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-backup-action': 'validate' },
        body: json,
      });
      const result: unknown = await response.json();
      if (!isApiResult(result) || !response.ok || !result.exportedAt || !result.counts) {
        throw new Error(isApiResult(result) && result.error ? result.error : 'Could not validate this backup');
      }
      setPreview({ exportedAt: result.exportedAt, counts: result.counts, json, fileName: file.name });
      setTypedConfirmation('');
      setMessage('Backup validated. Review the counts before restoring.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not read the backup file');
    } finally {
      setIsPending(false);
      setBusyAction(null);
    }
  };

  const restore = async () => {
    if (!preview || typedConfirmation !== 'RESTORE') return;
    if (!window.confirm('This replaces all current business data and settings with this backup. Continue?')) return;
    setIsPending(true);
    setBusyAction('restore');
    setMessage('');
    try {
      const response = await fetch('/api/backup', {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-backup-action': 'restore',
          'x-backup-confirm': 'confirmed',
        },
        body: preview.json,
      });
      const result: unknown = await response.json();
      if (!isApiResult(result) || !response.ok) {
        throw new Error(isApiResult(result) && result.error ? result.error : 'Backup restore failed');
      }
      setMessage('Backup restored successfully. The page has been refreshed.');
      setPreview(null);
      setFile(null);
      setTypedConfirmation('');
      router.refresh();
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Backup restore failed');
    } finally {
      setIsPending(false);
      setBusyAction(null);
    }
  };

  return (
    <section className="card backup-panel">
      <div>
        <p className="eyebrow">OWNER ONLY</p>
        <h2>Restore full backup</h2>
        <p className="muted-copy">
          Restore replaces the current business data and configuration. It does not import passwords or authentication
          secrets. Use a backup from this Supabase project so its user profiles match existing Auth accounts.
        </p>
      </div>
      <label className="file-picker">
        <span>Version 2 backup JSON</span>
        <input
          type="file"
          accept="application/json,.json"
          disabled={isPending}
          onChange={(event) => {
            setFile(event.target.files?.[0] ?? null);
            setPreview(null);
            setTypedConfirmation('');
            setMessage('');
          }}
        />
      </label>
      <button className="btn sec" type="button" disabled={!file || isPending} aria-busy={busyAction === 'validate' || undefined} onClick={validate}>
        {busyAction === 'validate' && <LoadingSpinner />}{busyAction === 'validate' ? 'Working…' : 'Validate and preview'}
      </button>
      {preview && (
        <div className="backup-preview">
          <h3>Validated: {preview.fileName}</h3>
          <p>Exported {new Date(preview.exportedAt).toLocaleString()}</p>
          <div className="table-scroll">
            <table className="t">
              <thead><tr><th>Data section</th><th>Records</th></tr></thead>
              <tbody>{BACKUP_TABLES.map((table) => (
                <tr key={table}><td>{table.replaceAll('_', ' ')}</td><td>{preview.counts[table]}</td></tr>
              ))}</tbody>
            </table>
          </div>
          <label className="confirmation-field">
            Type <strong>RESTORE</strong> to enable replacement
            <input
              className="inp"
              value={typedConfirmation}
              onChange={(event) => setTypedConfirmation(event.target.value)}
              autoComplete="off"
            />
          </label>
          <button className="btn btn-danger" type="button" disabled={typedConfirmation !== 'RESTORE' || isPending} aria-busy={busyAction === 'restore' || undefined} onClick={restore}>
            {busyAction === 'restore' && <LoadingSpinner />}{busyAction === 'restore' ? 'Restoring…' : 'Restore this backup'}
          </button>
        </div>
      )}
      {message && <p className="form-message" role="status">{message}</p>}
    </section>
  );
}
