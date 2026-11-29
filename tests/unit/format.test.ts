import { describe, expect, it } from 'vitest';
import { formatPhilippineDateTime } from '@/lib/format';

describe('Philippine timestamp formatting', () => {
  it('converts UTC timestamps to Philippine local time', () => {
    const formatted = formatPhilippineDateTime('2026-11-29T03:00:00.000Z');
    expect(formatted).toContain('Nov 29, 2026');
    expect(formatted).toContain('11:00:00 AM');
  });
});
