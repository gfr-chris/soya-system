import { describe, expect, it } from 'vitest';
import { MAX_CUSTOMERS_PER_BATCH, parseCustomerNames } from '@/features/admin/customer-input';

describe('bulk customer input', () => {
  it('accepts one or multiple names and ignores blank lines', () => {
    expect(parseCustomerNames('  Ana  \r\n\r\nBen \n')).toEqual(['Ana', 'Ben']);
    expect(parseCustomerNames('Cara')).toEqual(['Cara']);
  });

  it('rejects empty input and names that are too long', () => {
    expect(() => parseCustomerNames(' \n  ')).toThrow('Enter at least one customer name');
    expect(() => parseCustomerNames('x'.repeat(121))).toThrow('120 characters or fewer');
  });

  it('enforces the supported batch size', () => {
    const names = Array.from({ length: MAX_CUSTOMERS_PER_BATCH + 1 }, (_, index) => `Customer ${index}`);
    expect(() => parseCustomerNames(names.join('\n'))).toThrow('no more than 500');
  });
});
