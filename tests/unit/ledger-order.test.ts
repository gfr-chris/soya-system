import { describe, expect, it } from 'vitest';
import { moveCustomerInOrder, orderLedgerRows } from '@/features/ledger/order';

const rows = [
  { customerId: 'b', name: 'Bea' },
  { customerId: 'c', name: 'Cara' },
  { customerId: 'a', name: 'Ana' },
];

describe('ledger customer ordering', () => {
  it('sorts by name by default and uses the saved custom order when selected', () => {
    expect(orderLedgerRows(rows, 'name', ['b', 'c', 'a']).map((row) => row.customerId))
      .toEqual(['a', 'b', 'c']);
    expect(orderLedgerRows(rows, 'custom', ['c', 'b', 'a']).map((row) => row.customerId))
      .toEqual(['c', 'b', 'a']);
  });

  it('moves a customer before or after a target without losing other rows', () => {
    expect(moveCustomerInOrder(['a', 'b', 'c'], 'c', 'a')).toEqual(['c', 'a', 'b']);
    expect(moveCustomerInOrder(['a', 'b', 'c'], 'a', 'b', true)).toEqual(['b', 'a', 'c']);
    expect(moveCustomerInOrder(['a', 'b'], 'a', 'missing')).toBeNull();
  });
});
