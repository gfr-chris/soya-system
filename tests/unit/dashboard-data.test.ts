import { beforeEach, describe, expect, it, vi } from 'vitest';
import { loadStock } from '@/features/inventory/data';
import { loadLedger } from '@/features/ledger/data';
import { dashboardSoyaSummary, loadDashboardSummary } from '@/features/dashboard/data';

vi.mock('@/features/inventory/data', () => ({ loadStock: vi.fn() }));
vi.mock('@/features/ledger/data', () => ({ loadLedger: vi.fn() }));

beforeEach(() => vi.clearAllMocks());

describe('dashboard summary loading', () => {
  it('falls back to existing loaders when the database summary RPC is not deployed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.mocked(loadLedger).mockResolvedValue({
      period: { label: 'December' },
      products: [
        { id: 'balde', code: 'balde', pricing_mode: 'unit_price' },
        { id: 'sago', code: 'sago', pricing_mode: 'manual_amount' },
      ],
      rows: [{
        accountId: 'account',
        customerId: 'customer',
        name: 'Customer',
        opening: 10,
        paid: 3,
        items: { balde: { value: 2, adjustment: 0.5, price: 5 }, sago: { value: 4, price: null } },
      }],
    });
    vi.mocked(loadStock).mockResolvedValue([
      { id: 'cup', name: '3oz Cup', status: 'low' },
      { id: 'sugar', name: 'Sugar', status: 'ok' },
    ] as Awaited<ReturnType<typeof loadStock>>);
    const sb = {
      rpc: (name: string) => name === 'ensure_open_period'
        ? Promise.resolve({ data: 'period', error: null })
        : { single: async () => ({ data: null, error: { code: 'PGRST202', message: 'function not found' } }) },
      from: () => ({
        select: () => ({
          eq: () => ({
            maybeSingle: async () => ({
              data: { value_json: { multiplier: 2, adder: 1 } },
              error: null,
            }),
          }),
        }),
      }),
    };

    const summary = await loadDashboardSummary(sb);

    expect(summary).toEqual({
      period_label: 'December',
      customer_count: 1,
      outstanding: 23.5,
      sago_total: 4,
      balde_quantity: 2.5,
      soya_multiplier: 2,
      soya_adder: 1,
      low_stock_names: ['3oz Cup'],
    });
    expect(dashboardSoyaSummary(summary)).toBe(6);
  });
});
