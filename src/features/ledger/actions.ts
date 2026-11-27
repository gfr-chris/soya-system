'use server';
import { revalidatePath } from 'next/cache';
import { requireUser } from '@/lib/auth';

export async function saveEntries(entries: Array<{
  accountId: string;
  values: Record<string, number>;
  payment: number;
  markChange: boolean;
  openingBalance?: number;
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
