import { describe, expect, it } from 'vitest';
import { summarizeStockMovements } from '@/features/inventory/data';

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
