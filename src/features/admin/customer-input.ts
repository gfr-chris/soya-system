export const MAX_CUSTOMERS_PER_BATCH = 500;

export function parseCustomerNames(input: string): string[] {
  const names = input.split(/\r?\n/).map((name) => name.trim()).filter(Boolean);
  if (names.length === 0) throw new RangeError('Enter at least one customer name');
  if (names.length > MAX_CUSTOMERS_PER_BATCH) {
    throw new RangeError(`Add no more than ${MAX_CUSTOMERS_PER_BATCH} customers at a time`);
  }
  if (names.some((name) => name.length > 120)) {
    throw new RangeError('Each customer name must be 120 characters or fewer');
  }
  return names;
}
