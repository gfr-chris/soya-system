import { describe, expect, it } from 'vitest';
import { forecastFinancialOutlook } from '@/features/dashboard/forecast';

describe('financial outlook forecast', () => {
  it('returns null when no closed period history exists', () => {
    expect(forecastFinancialOutlook([])).toBeNull();
  });

  it('projects 4-week and 6-week sales, collections, expenses, and net profit from reviewed history', () => {
    const asOf = new Date('2026-12-28T00:00:00Z');
    const outlook = forecastFinancialOutlook([
      {
        startsAt: '2026-12-07T00:00:00Z',
        endsAt: '2026-12-14T00:00:00Z',
        sales: 10000,
        collections: 9200,
        expenses: 4000,
        expensesReviewed: true,
        outstanding: 800,
      },
      {
        startsAt: '2026-12-14T00:00:00Z',
        endsAt: '2026-12-21T00:00:00Z',
        sales: 11000,
        collections: 10100,
        expenses: 4200,
        expensesReviewed: true,
        outstanding: 900,
      },
      {
        startsAt: '2026-12-21T00:00:00Z',
        endsAt: '2026-12-28T00:00:00Z',
        sales: 12000,
        collections: 11400,
        expenses: 4500,
        expensesReviewed: true,
        outstanding: 600,
      },
    ], asOf);

    expect(outlook).not.toBeNull();
    expect(outlook!.periodsUsed).toBe(3);
    expect(outlook!.expensePeriodsUsed).toBe(3);
    expect(outlook!.fourWeeks.sales.estimate).toBeGreaterThan(40000);
    expect(outlook!.sixWeeks.sales.estimate).toBeGreaterThan(outlook!.fourWeeks.sales.estimate);
    expect(outlook!.fourWeeks.expenses).not.toBeNull();
    expect(outlook!.fourWeeks.profit).not.toBeNull();
    expect(outlook!.fourWeeks.profit!.estimate).toBeCloseTo(
      outlook!.fourWeeks.sales.estimate - outlook!.fourWeeks.expenses!.estimate,
      5,
    );
  });
});
