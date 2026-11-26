'use server';
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth';

/** Explicit Save: the database function validates and commits lines, payment, and audit atomically. */
export async function saveEntry(i: { accountId: string; values: Record<string, number>; payment: number; markChange: boolean }): Promise<{ error?: string }> {
  try {
    const { sb } = await requireUser();
    const { error } = await sb.rpc('save_ledger_entry', {
      p_account_id: i.accountId,
      p_values: i.values,
      p_payment: i.payment,
      p_mark_change: i.markChange,
    });
    if (error) throw new Error(error.message);
    revalidatePath('/ledger');
    return {};
  } catch (e) { return { error: (e as Error).message }; }
}

export async function saveEntries(entries: Array<{
  accountId: string;
  values: Record<string, number>;
  payment: number;
  markChange: boolean;
}>): Promise<{ error?: string }> {
  try {
    const { sb } = await requireUser();
    const { data: savedCount, error } = await sb.rpc('save_ledger_entries', { p_entries: entries });
    if (error) throw new Error(error.message);
    if (savedCount !== entries.length) throw new Error('The saved entry count did not match the request');
    revalidatePath('/ledger');
    return {};
  } catch (e) {
    return { error: e instanceof Error ? e.message : 'Could not save ledger entries' };
  }
}
