import { afterEach, describe, expect, it, vi } from 'vitest';
import { loadStock, summarizeStockMovements } from '@/features/inventory/data';

afterEach(() => vi.restoreAllMocks());

describe('stock movement summaries', () => {
  it('aggregates counts and finds the latest movement independent of query order', () => {
    const summary = summarizeStockMovements([
      { product_id: 'sugar', quantity_delta: '10', created_at: '2026-01-03T10:00:00Z' },
      { product_id: 'bottle', quantity_delta: -2, created_at: '2026-01-02T10:00:00Z' },
      { product_id: 'sugar', quantity_delta: '-3', created_at: '2026-01-01T10:00:00Z' },
    ]);

    expect(summary.get('sugar')).toEqual({ count: 7, last: '2026-01-03T10:00:00Z' });
    expect(summary.get('bottle')).toEqual({ count: -2, last: '2026-01-02T10:00:00Z' });
    expect(summary.has('missing')).toBe(false);
  });
});

describe('inventory summary loading', () => {
  it('uses the aggregated stock summary and preserves tracked-item statuses', async () => {
    const sb = {
      rpc: async () => ({
        data: [
          { product_id: 'cup', code: 'cup_3oz', name: '3oz Cup', reorder_threshold: 5, stock_count: '4', last_movement: '2026-01-03T10:00:00Z' },
          { product_id: 'sugar', code: 'sugar', name: 'Sugar', reorder_threshold: 3, stock_count: null, last_movement: null },
        ],
        error: null,
      }),
    };

    await expect(loadStock(sb)).resolves.toEqual([
      { id: 'cup', code: 'cup_3oz', name: '3oz Cup', reorder_threshold: 5, count: 4, last: '2026-01-03T10:00:00Z', status: 'low' },
      { id: 'sugar', code: 'sugar', name: 'Sugar', reorder_threshold: 3, count: null, last: null, status: 'ok' },
    ]);
  });

  it('surfaces database errors from the stock summary RPC', async () => {
    const sb = { rpc: async () => ({ data: null, error: { message: 'summary unavailable' } }) };
    await expect(loadStock(sb)).rejects.toThrow('summary unavailable');
  });

  it('uses the legacy query only when the summary RPC has not been deployed', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    const productsQuery = {
      select: () => productsQuery,
      eq: () => productsQuery,
      order: async () => ({
        data: [{ id: 'cup', code: 'cup_3oz', name: '3oz Cup', reorder_threshold: 4 }],
        error: null,
      }),
    };
    const sb = {
      rpc: async () => ({ data: null, error: { code: 'PGRST202', message: 'function not found' } }),
      from: (table: string) => table === 'products'
        ? productsQuery
        : { select: async () => ({
            data: [{ product_id: 'cup', quantity_delta: '3', created_at: '2026-01-03T10:00:00Z' }],
            error: null,
          }) },
    };

    await expect(loadStock(sb)).resolves.toEqual([
      { id: 'cup', code: 'cup_3oz', name: '3oz Cup', reorder_threshold: 4, count: 3, last: '2026-01-03T10:00:00Z', status: 'low' },
    ]);
  });
});
