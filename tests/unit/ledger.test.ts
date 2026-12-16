import { describe, it, expect } from 'vitest';
import {
  adjustBalde, carryForward, computeAccount, currentCharges, isStockTracked, lineAmount,
  parseBaldeOrderInput, stockStatus, summarizeBaldeDistribution,
} from '@/lib/domain/ledger';

const acct = (previousBalance: number, charges: number, payment: number, markedAsChange = false) =>
  computeAccount({ previousBalance, charges, payment, markedAsChange });

describe('account calculation', () => {
  it('no balance, no sales, no payment', () => {
    expect(acct(0, 0, 0)).toEqual({
      overallBalance: 0, potentialOverpayment: 0, recordedChange: 0, unclassifiedOverpayment: 0, newBalance: 0,
    });
  });
  it('partial payment leaves a balance and no change', () => {
    const r = acct(50, 150, 120);
    expect(r.newBalance).toBe(80);
    expect(r.recordedChange).toBe(0);
  });
  it('exact payment settles with no change', () => {
    const r = acct(0, 200, 200);
    expect(r.newBalance).toBe(0);
    expect(r.potentialOverpayment).toBe(0);
  });
  it('excess not marked: change stays 0, excess is unclassified', () => {
    const r = acct(0, 200, 250);
    expect(r.newBalance).toBe(0);
    expect(r.potentialOverpayment).toBe(50);
    expect(r.recordedChange).toBe(0);
    expect(r.unclassifiedOverpayment).toBe(50);
  });
  it('excess marked as change records the potential overpayment', () => {
    const r = acct(0, 200, 250, true);
    expect(r.recordedChange).toBe(50);
    expect(r.unclassifiedOverpayment).toBe(0);
  });
  it('avoids floating-point drift', () => {
    expect(acct(0.1, 0.2, 0.3).newBalance).toBe(0);
  });
});

describe('Sago direct amount', () => {
  it('₱48 adds exactly ₱48 with no price formula', () => {
    expect(lineAmount({ mode: 'manual_amount', amount: 48 })).toBe(48);
    expect(currentCharges([
      { mode: 'unit_price', quantity: 2, unitPrice: 10 },
      { mode: 'manual_amount', amount: 48 },
    ])).toBe(68);
  });
  it('rejects negative Sago amounts', () => {
    expect(() => lineAmount({ mode: 'manual_amount', amount: -1 })).toThrow();
  });
});

describe('Balde adjustment', () => {
  it('adds and subtracts in 0.25 steps', () => {
    expect(adjustBalde(1, 0.25)).toBe(1.25);
    expect(adjustBalde(1, -0.75)).toBe(0.25);
  });
  it('rejects going below zero or off-step deltas', () => {
    expect(() => adjustBalde(0.25, -0.5)).toThrow();
    expect(() => adjustBalde(1, 0.1)).toThrow();
  });
  it('parses decimal order input without losing the fractional part', () => {
    expect(parseBaldeOrderInput('1.5')).toBe(1.5);
    expect(parseBaldeOrderInput('1.')).toBe(1);
    expect(parseBaldeOrderInput('.5')).toBe(0.5);
    expect(parseBaldeOrderInput('1,5')).toBe(1.5);
    expect(parseBaldeOrderInput('')).toBe(0);
    expect(parseBaldeOrderInput('1.3')).toBeNull();
  });
  it('nets transfers before identifying aggregate surplus or shortage', () => {
    expect(summarizeBaldeDistribution([
      { initialOrder: 1.5, adjustment: -0.25 },
      { initialOrder: 1.25, adjustment: 0.25 },
    ])).toEqual({
      initialTotal: 2.75,
      netAdjustment: 0,
      surplus: 0,
      shortage: 0,
      hasAdjustments: true,
    });
    expect(summarizeBaldeDistribution([
      { initialOrder: 1.5, adjustment: -0.25 },
    ])).toMatchObject({ initialTotal: 1.5, netAdjustment: -0.25, shortage: 0.25 });
    expect(summarizeBaldeDistribution([
      { initialOrder: 1.5, adjustment: 0.25 },
    ])).toMatchObject({ initialTotal: 1.5, netAdjustment: 0.25, surplus: 0.25 });
  });
});

describe('inventory tracking', () => {
  it('tracks exactly the eight approved items', () => {
    ['cup_3oz', 'cup_5oz', 'cup_6oz', 'cup_7oz', 'cup_8oz', 'cup_10oz', 'sugar', 'bottle']
      .forEach((c) => expect(isStockTracked(c)).toBe(true));
    ['balde', 'sago', 'bottle_soya', 'tabo']
      .forEach((c) => expect(isStockTracked(c)).toBe(false));
  });
  it('untracked items never raise alerts', () => {
    expect(stockStatus('sago', 0, 10)).toBe('not_tracked');
  });
  it('alerts come only from a saved count vs threshold', () => {
    expect(stockStatus('sugar', 50, 10)).toBe('ok');
    expect(stockStatus('sugar', 10, 10)).toBe('low');
    expect(stockStatus('sugar', 0, 10)).toBe('out');
  });
});

describe('period close', () => {
  it('carries unpaid balance forward', () => {
    expect(carryForward(acct(20, 100, 50).newBalance)).toBe(70);
  });
});
