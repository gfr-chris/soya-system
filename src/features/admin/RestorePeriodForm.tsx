'use client';
import { restorePeriodSnapshot } from './actions';
import SubmitButton from '@/components/SubmitButton';

export default function RestorePeriodForm({ snapshotId, sourceLabel }: { snapshotId: string; sourceLabel: string }) {
  const defaultLabel = `Restored — ${sourceLabel}`.slice(0, 120);
  return (
    <form
      action={restorePeriodSnapshot}
      className="restore-period-form"
      onSubmit={(event) => {
        if (!window.confirm('This closes the current period after saving a recovery snapshot, then opens a new period from the selected historical snapshot. Continue?')) {
          event.preventDefault();
        }
      }}
    >
      <input type="hidden" name="snapshotId" value={snapshotId} />
      <label className="field-label" htmlFor="restored-period-label">Name for restored period</label>
      <input id="restored-period-label" className="inp" name="label" maxLength={120} required defaultValue={defaultLabel} />
      <label className="check-line"><input type="checkbox" name="confirm" required /> I reviewed the snapshot and want to restore it</label>
      <SubmitButton className="btn btn-danger" pendingText="Restoring…">Restore snapshot</SubmitButton>
    </form>
  );
}
