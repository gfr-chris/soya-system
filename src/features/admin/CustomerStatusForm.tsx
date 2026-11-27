'use client';
import { setCustomerStatus } from './actions';
import SubmitButton from '@/components/SubmitButton';

export default function CustomerStatusForm({ id, name, status }: { id: string; name: string; status: 'active' | 'archived' }) {
  const nextStatus = status === 'active' ? 'archived' : 'active';
  const actionLabel = nextStatus === 'archived' ? 'Archive' : 'Restore';
  return (
    <form action={setCustomerStatus} onSubmit={(event) => {
      if (!window.confirm(`${actionLabel} ${name}? ${nextStatus === 'archived' ? 'Their ledger history will be preserved.' : 'They will return to the active customer list.'}`)) {
        event.preventDefault();
      }
    }}>
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="status" value={nextStatus} />
      <SubmitButton className="btn sec" pendingText={nextStatus === 'archived' ? 'Archiving…' : 'Restoring…'}>{actionLabel}</SubmitButton>
    </form>
  );
}
