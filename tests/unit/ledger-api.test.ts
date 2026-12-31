import { beforeEach, describe, expect, it, vi } from 'vitest';
import { revalidatePath } from 'next/cache';
import { createClient } from '@/lib/supabase/server';
import { POST } from '@/app/api/ledger/route';

vi.mock('next/cache', () => ({ revalidatePath: vi.fn() }));
vi.mock('@/lib/supabase/server', () => ({ createClient: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

function makeSupabaseMock(options: {
  userId?: string | null;
  active?: boolean;
  role?: 'staff' | 'admin' | 'owner';
  rpcResult?: { data: unknown; error: { message: string } | null };
}) {
  const rpc = vi.fn().mockResolvedValue(options.rpcResult ?? { data: 1, error: null });
  return {
    rpc,
    auth: {
      getClaims: vi.fn().mockResolvedValue({
        data: options.userId ? { claims: { sub: options.userId } } : null,
      }),
    },
    from: vi.fn().mockReturnValue({
      select: vi.fn().mockReturnValue({
        eq: vi.fn().mockReturnValue({
          single: vi.fn().mockResolvedValue({
            data: options.active === false
              ? { role: options.role ?? 'staff', is_active: false }
              : { role: options.role ?? 'staff', is_active: true },
          }),
        }),
      }),
    }),
  };
}

describe('POST /api/ledger', () => {
  it('returns 401 JSON instead of stale Server Action crashes when unauthenticated', async () => {
    vi.mocked(createClient).mockResolvedValue(makeSupabaseMock({ userId: null }) as any);

    const response = await POST(new Request('http://localhost/api/ledger', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'current', entries: [{ accountId: 'a1', values: {}, payment: 0, markChange: false }] }),
    }));

    expect(response.status).toBe(401);
    expect(await response.json()).toMatchObject({ error: expect.stringContaining('session') });
  });

  it('saves open-period cleared product fields via save_ledger_entries RPC and revalidates paths', async () => {
    const sb = makeSupabaseMock({ userId: 'user-1', rpcResult: { data: 1, error: null } });
    vi.mocked(createClient).mockResolvedValue(sb as any);

    const entries = [{
      accountId: 'acc-1',
      values: { 'prod-balde': 0, 'prod-sago': 0 },
      payment: 0,
      markChange: false,
    }];
    const response = await POST(new Request('http://localhost/api/ledger', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'current', entries }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ savedCount: 1 });
    expect(sb.rpc).toHaveBeenCalledWith('save_ledger_entries', { p_entries: entries });
    expect(revalidatePath).toHaveBeenCalledWith('/ledger');
  });

  it('saves historical ledger edits via save_historical_ledger_entries RPC', async () => {
    const sb = makeSupabaseMock({ userId: 'user-1', rpcResult: { data: 1, error: null } });
    vi.mocked(createClient).mockResolvedValue(sb as any);

    const entries = [{ accountId: 'acc-1', values: { 'prod-balde': 1 }, markChange: false }];
    const response = await POST(new Request('http://localhost/api/ledger', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ mode: 'historical', periodId: 'period-1', entries }),
    }));

    expect(response.status).toBe(200);
    expect(await response.json()).toEqual({ savedCount: 1 });
    expect(sb.rpc).toHaveBeenCalledWith('save_historical_ledger_entries', {
      p_period_id: 'period-1',
      p_entries: entries,
    });
    expect(revalidatePath).toHaveBeenCalledWith('/periods');
  });
});
