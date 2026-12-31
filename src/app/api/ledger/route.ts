import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';

export async function POST(request: Request) {
  const sb = await createClient();
  const { data: claimsData } = await sb.auth.getClaims();
  const userId = claimsData?.claims?.sub;
  if (typeof userId !== 'string') {
    return Response.json(
      { error: 'Your session has expired. Sign in again to save your ledger changes.' },
      { status: 401, headers: { 'cache-control': 'no-store' } },
    );
  }

  const { data: profile } = await sb
    .from('profiles')
    .select('role,is_active')
    .eq('user_id', userId)
    .single();
  if (!profile?.is_active) {
    return Response.json(
      { error: 'This account is inactive and cannot save ledger changes.' },
      { status: 403, headers: { 'cache-control': 'no-store' } },
    );
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return Response.json(
      { error: 'Invalid ledger save payload.' },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }

  if (typeof body !== 'object' || body === null || Array.isArray(body)) {
    return Response.json(
      { error: 'Invalid ledger save payload.' },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }

  const payload = body as {
    mode?: unknown;
    periodId?: unknown;
    entries?: unknown;
  };

  if (!Array.isArray(payload.entries) || payload.entries.length === 0) {
    return Response.json(
      { error: 'Ledger entries must be a non-empty array.' },
      { status: 400, headers: { 'cache-control': 'no-store' } },
    );
  }

  if (payload.mode === 'historical') {
    if (typeof payload.periodId !== 'string' || payload.periodId.trim() === '') {
      return Response.json(
        { error: 'The historical period ID is required.' },
        { status: 400, headers: { 'cache-control': 'no-store' } },
      );
    }

    const { data: savedCount, error } = await sb.rpc('save_historical_ledger_entries', {
      p_period_id: payload.periodId,
      p_entries: payload.entries,
    });
    if (error) {
      return Response.json(
        { error: error.message },
        { status: 422, headers: { 'cache-control': 'no-store' } },
      );
    }
    if (savedCount !== payload.entries.length) {
      return Response.json(
        { error: 'The saved entry count did not match the request.' },
        { status: 422, headers: { 'cache-control': 'no-store' } },
      );
    }

    revalidatePath('/periods');
    revalidatePath('/ledger');
    revalidatePath('/inventory');
    revalidatePath('/dashboard');
    revalidatePath('/reports');
    return Response.json({ savedCount }, { headers: { 'cache-control': 'no-store' } });
  }

  const { data: savedCount, error } = await sb.rpc('save_ledger_entries', {
    p_entries: payload.entries,
  });
  if (error) {
    return Response.json(
      { error: error.message },
      { status: 422, headers: { 'cache-control': 'no-store' } },
    );
  }
  if (savedCount !== payload.entries.length) {
    return Response.json(
      { error: 'The saved entry count did not match the request.' },
      { status: 422, headers: { 'cache-control': 'no-store' } },
    );
  }

  revalidatePath('/ledger');
  revalidatePath('/dashboard');
  revalidatePath('/reports');
  return Response.json({ savedCount }, { headers: { 'cache-control': 'no-store' } });
}
