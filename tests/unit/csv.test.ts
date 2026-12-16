import { describe, expect, it } from 'vitest';
import { toCsv } from '@/lib/csv';

describe('toCsv', () => {
  it('quotes and escapes values and includes a UTF-8 spreadsheet marker', () => {
    expect(toCsv([['Customer', 'Amount'], ['Rice, & Sons', 12.5], ['A "quoted" name', null]])).toBe(
      '\uFEFF"Customer","Amount"\r\n"Rice, & Sons","12.5"\r\n"A ""quoted"" name",""\r\n',
    );
  });

  it('neutralizes spreadsheet formulas from customer supplied text', () => {
    expect(toCsv([['Name'], ['=1+1'], ['  @SUM(A1:A2)'], ['-2']])).toBe(
      '\uFEFF"Name"\r\n"\'=1+1"\r\n"\'  @SUM(A1:A2)"\r\n"\'-2"\r\n',
    );
  });
});
