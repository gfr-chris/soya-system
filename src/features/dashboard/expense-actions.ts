'use server';

import { revalidatePath } from 'next/cache';
import { audit, requireUser } from '@/lib/auth';
import { EXPENSE_CATEGORIES, type ExpenseCategory } from './expense-categories';

export type ExpenseActionState = { status: 'idle' | 'success' | 'error'; message: string };
const validId = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const validCategories = new Set<string>(EXPENSE_CATEGORIES.map((category) => category.value));

const expenseError = (error: unknown) => ({
  status: 'error' as const,
  message: error instanceof Error ? error.message : 'Could not save the expense.',
});

export async function addBusinessExpense(_previous: ExpenseActionState, fd: FormData): Promise<ExpenseActionState> {
  try {
    const { sb, user } = await requireUser('admin');
    const periodId = fd.get('periodId');
    const category = fd.get('category');
    const description = String(fd.get('description') ?? '').trim();
    const rawAmount = fd.get('amount');
    const expenseDate = fd.get('expenseDate');
    if (typeof periodId !== 'string' || !validId.test(periodId)) throw new RangeError('The open period is invalid. Reload the dashboard.');
    if (typeof category !== 'string' || !validCategories.has(category)) throw new RangeError('Choose a valid expense category.');
    if (!description || description.length > 180) throw new RangeError('Enter an expense description of up to 180 characters.');
    if (typeof rawAmount !== 'string' || rawAmount.trim() === '' || !Number.isFinite(Number(rawAmount)) || Number(rawAmount) <= 0) {
      throw new RangeError('Enter an expense amount greater than zero.');
    }
    const parsedExpenseDate = typeof expenseDate === 'string'
      ? new Date(`${expenseDate}T00:00:00.000Z`)
      : null;
    if (typeof expenseDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(expenseDate)
      || !parsedExpenseDate || !Number.isFinite(parsedExpenseDate.getTime())
      || parsedExpenseDate.toISOString().slice(0, 10) !== expenseDate) {
      throw new RangeError('Choose a valid expense date.');
    }

    const { data: period, error: periodError } = await sb.from('periods')
      .select('id,starts_at').eq('id', periodId).eq('status', 'open').single();
    if (periodError || !period) throw new RangeError('The selected period is no longer open. Reload the dashboard.');
    if (expenseDate < String(period.starts_at).slice(0, 10)) {
      throw new RangeError('The expense date must be within the current period.');
    }
    const amount = Math.round(Number(rawAmount) * 100) / 100;
    const row = {
      period_id: periodId,
      expense_date: expenseDate,
      category: category as ExpenseCategory,
      description,
      amount,
      created_by: user.id,
    };
    const { data: inserted, error } = await sb.from('business_expenses').insert(row).select('id').single();
    if (error) throw new Error(error.message);
    await audit(sb, user.id, 'expense.record', 'business_expense', inserted.id, null, row);
    revalidatePath('/dashboard');
    return { status: 'success', message: 'Expense recorded for the open period.' };
  } catch (error) {
    return expenseError(error);
  }
}

export async function markExpensesReviewed(_previous: ExpenseActionState, fd: FormData): Promise<ExpenseActionState> {
  try {
    const { sb, user } = await requireUser('admin');
    const periodId = fd.get('periodId');
    if (typeof periodId !== 'string' || !validId.test(periodId)) throw new RangeError('The open period is invalid. Reload the dashboard.');
    const reviewedAt = new Date().toISOString();
    const { data: period, error } = await sb.from('periods')
      .update({ expenses_reviewed_at: reviewedAt }).eq('id', periodId).eq('status', 'open')
      .select('id,label,expenses_reviewed_at').single();
    if (error || !period) throw new Error(error?.message ?? 'The selected period is no longer open.');
    await audit(sb, user.id, 'expense.review', 'period', periodId, null, { expenses_reviewed_at: reviewedAt });
    revalidatePath('/dashboard');
    return { status: 'success', message: 'Expense check completed for this period.' };
  } catch (error) {
    return expenseError(error);
  }
}

export async function removeBusinessExpense(_previous: ExpenseActionState, fd: FormData): Promise<ExpenseActionState> {
  try {
    const { sb, user } = await requireUser('admin');
    const id = fd.get('expenseId');
    if (typeof id !== 'string' || !validId.test(id)) throw new RangeError('Choose a valid expense.');
    const { data: expense, error: expenseErrorResult } = await sb.from('business_expenses')
      .select('*').eq('id', id).single();
    if (expenseErrorResult || !expense) throw new RangeError('That expense could not be found.');
    const { data: period, error: periodError } = await sb.from('periods')
      .select('status').eq('id', expense.period_id).single();
    if (periodError || period?.status !== 'open') throw new RangeError('Expenses in a closed period cannot be removed.');
    const { error } = await sb.from('business_expenses').delete().eq('id', id);
    if (error) throw new Error(error.message);
    await audit(sb, user.id, 'expense.remove', 'business_expense', id, expense, null);
    revalidatePath('/dashboard');
    return { status: 'success', message: 'Expense removed from the open period.' };
  } catch (error) {
    return expenseError(error);
  }
}

