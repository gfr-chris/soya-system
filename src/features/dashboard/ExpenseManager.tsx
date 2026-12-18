'use client';

import { useActionState } from 'react';
import SubmitButton from '@/components/SubmitButton';
import { peso } from '@/lib/format';
import { EXPENSE_CATEGORIES, expenseCategoryLabel } from './expense-categories';
import { addBusinessExpense, markExpensesReviewed, removeBusinessExpense, type ExpenseActionState } from './expense-actions';

type Expense = {
  id: string;
  expense_date: string;
  category: string;
  description: string;
  amount: number | string;
};

const initialState: ExpenseActionState = { status: 'idle', message: '' };

function RemoveExpenseForm({ expense }: { expense: Expense }) {
  const [state, formAction] = useActionState(removeBusinessExpense, initialState);
  return <form action={formAction} onSubmit={(event) => {
    if (!window.confirm(`Remove “${expense.description}” (${peso(Number(expense.amount))}) from this open period?`)) event.preventDefault();
  }}>
    <input type="hidden" name="expenseId" value={expense.id} />
    <SubmitButton className="btn sec expense-remove-button" pendingText="Removing…">Remove</SubmitButton>
    {state.message && <span className={`expense-row-message is-${state.status}`} role={state.status === 'error' ? 'alert' : 'status'}>{state.message}</span>}
  </form>;
}

export default function ExpenseManager({
  periodId,
  periodLabel,
  expenses,
  total,
  today,
  reviewedAt,
}: {
  periodId: string;
  periodLabel: string;
  expenses: Expense[];
  total: number;
  today: string;
  reviewedAt: string | null;
}) {
  const [state, formAction] = useActionState(addBusinessExpense, initialState);
  const [reviewState, reviewAction] = useActionState(markExpensesReviewed, initialState);

  return (
    <section className="card expense-manager">
      <div className="expense-manager-heading">
        <div><p className="eyebrow">COSTS &amp; PROFIT</p><h2>Record expenses</h2>
          <p className="muted-copy">Entries are added to {periodLabel}. Closed-period expenses become part of the forecast history.</p>
        </div>
        <div className="expense-period-total"><span>Open-period expenses</span><strong>{peso(total)}</strong></div>
      </div>

      <form action={formAction} className="expense-entry-form">
        <input type="hidden" name="periodId" value={periodId} />
        <label><span>Date</span><input className="inp" type="date" name="expenseDate" defaultValue={today} required /></label>
        <label><span>Category</span><select className="inp" name="category" required defaultValue={EXPENSE_CATEGORIES[0].value}>
          {EXPENSE_CATEGORIES.map((category) => <option key={category.value} value={category.value}>{category.label}</option>)}
        </select></label>
        <label className="expense-description-field"><span>Description</span><input className="inp" name="description" maxLength={180} placeholder="e.g. Soya beans, delivery, electricity" required /></label>
        <label><span>Amount</span><input className="inp" type="number" name="amount" min="0.01" step="0.01" placeholder="0.00" required /></label>
        <SubmitButton pendingText="Saving…">Add expense</SubmitButton>
      </form>
      {state.message && <p className={`form-message expense-form-message is-${state.status}`} role={state.status === 'error' ? 'alert' : 'status'}>{state.message}</p>}

      <div className="expense-review-row">
        <div><strong>{reviewedAt ? 'Expense check complete' : 'Expense check needed'}</strong>
          <span>{reviewedAt ? 'New or removed expenses will reset this check.' : 'Mark complete even if the period had no expenses.'}</span>
        </div>
        {reviewedAt ? <span className="expense-reviewed-pill">Reviewed</span> : <form action={reviewAction}>
          <input type="hidden" name="periodId" value={periodId} />
          <SubmitButton className="btn sec" pendingText="Saving…">Mark expenses complete</SubmitButton>
        </form>}
      </div>
      {reviewState.message && <p className={`form-message expense-form-message is-${reviewState.status}`} role={reviewState.status === 'error' ? 'alert' : 'status'}>{reviewState.message}</p>}

      {expenses.length > 0 ? <div className="table-scroll expense-table-scroll">
        <table className="t expense-table">
          <thead><tr><th>Date</th><th>Category</th><th>Description</th><th>Amount</th><th><span className="sr-only">Actions</span></th></tr></thead>
          <tbody>{expenses.map((expense) => <tr key={expense.id}>
            <td>{new Intl.DateTimeFormat('en-PH', { year: 'numeric', month: 'short', day: 'numeric', timeZone: 'UTC' }).format(new Date(`${expense.expense_date}T00:00:00.000Z`))}</td>
            <td>{expenseCategoryLabel(expense.category)}</td>
            <td>{expense.description}</td>
            <td className="expense-amount">{peso(Number(expense.amount))}</td>
            <td><RemoveExpenseForm expense={expense} /></td>
          </tr>)}</tbody>
        </table>
      </div> : <p className="muted-copy expense-empty">No expenses recorded for this open period.</p>}
      <p className="expense-note">Profit estimates use sales minus expenses from periods marked complete. Add raw materials, packaging, labor, and overhead for a more complete estimate.</p>
    </section>
  );
}
