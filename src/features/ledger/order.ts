export type LedgerSortMode = 'name' | 'custom' | 'balance_high' | 'balance_low';

type OrderableCustomer = { customerId: string; name: string };

export function orderLedgerRows<T extends OrderableCustomer>(
  rows: readonly T[],
  sortMode: LedgerSortMode,
  customOrder: readonly string[],
  balanceByCustomer: ReadonlyMap<string, number> = new Map(),
): T[] {
  const byName = [...rows].sort((a, b) => a.name.localeCompare(b.name));
  if (sortMode === 'name') return byName;
  if (sortMode === 'balance_high' || sortMode === 'balance_low') {
    const direction = sortMode === 'balance_high' ? -1 : 1;
    return byName.sort((a, b) => direction * (
      (balanceByCustomer.get(a.customerId) ?? 0) - (balanceByCustomer.get(b.customerId) ?? 0)
    ) || a.name.localeCompare(b.name));
  }
  const rank = new Map(customOrder.map((customerId, index) => [customerId, index]));
  return byName.sort((a, b) => (rank.get(a.customerId) ?? Number.MAX_SAFE_INTEGER)
    - (rank.get(b.customerId) ?? Number.MAX_SAFE_INTEGER) || a.name.localeCompare(b.name));
}

export function moveCustomerInOrder(
  order: readonly string[],
  customerId: string,
  targetId: string,
  after = false,
): string[] | null {
  const nextOrder = [...order];
  const sourceIndex = nextOrder.indexOf(customerId);
  const targetIndex = nextOrder.indexOf(targetId);
  if (sourceIndex < 0 || targetIndex < 0 || sourceIndex === targetIndex) return null;
  nextOrder.splice(sourceIndex, 1);
  const insertIndex = nextOrder.indexOf(targetId) + (after ? 1 : 0);
  nextOrder.splice(insertIndex, 0, customerId);
  return nextOrder;
}
