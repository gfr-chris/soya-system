// Single source of truth for Soya business rules (Guideline v3, Section 5).
// Money is computed in integer centavos to avoid binary floating-point drift.

export const TRACKED_CODES = [
  'cup_3oz', 'cup_5oz', 'cup_6oz', 'cup_7oz', 'cup_8oz', 'cup_10oz', 'sugar', 'bottle', 'soya_beans_stock',
] as const;
export type TrackedCode = (typeof TRACKED_CODES)[number];

/** Sale stock products plus the internal soya-bean stock record. */
export const isStockTracked = (code: string): code is TrackedCode =>
  (TRACKED_CODES as readonly string[]).includes(code);

/** Excludes internal inventory-only stock records (Soya Beans) from customer ledger columns. */
export const isLedgerProductCode = (code: string): boolean =>
  code !== 'soya_beans_stock';

export const toCentavos = (pesos: number): number => Math.round(pesos * 100);
export const toPesos = (centavos: number): number => centavos / 100;

export type LedgerLine =
  | { mode: 'unit_price'; quantity: number; unitPrice: number } // qty × saved price snapshot
  | { mode: 'manual_amount'; amount: number }; // Sago Amount (₱): added exactly as entered

export function lineAmount(line: LedgerLine): number {
  if (line.mode === 'manual_amount') {
    if (line.amount < 0) throw new RangeError('Sago amount cannot be negative');
    return line.amount;
  }
  if (line.quantity < 0 || line.unitPrice < 0) throw new RangeError('Negative quantity/price');
  return toPesos(Math.round(line.quantity * toCentavos(line.unitPrice)));
}

export const currentCharges = (lines: LedgerLine[]): number =>
  toPesos(lines.reduce((sum, l) => sum + toCentavos(lineAmount(l)), 0));

export interface AccountResult {
  overallBalance: number; // previous + current charges
  potentialOverpayment: number; // MAX(payment − overall, 0)
  recordedChange: number; // only when explicitly marked
  unclassifiedOverpayment: number; // excess not (yet) marked as change
  newBalance: number; // MAX(overall − payment, 0)
}

export function computeAccount(input: {
  previousBalance: number;
  charges: number;
  payment: number;
  markedAsChange: boolean;
}): AccountResult {
  const { previousBalance, charges, payment, markedAsChange } = input;
  if ([previousBalance, charges, payment].some((n) => n < 0)) throw new RangeError('Negative amount');
  const overall = toCentavos(previousBalance) + toCentavos(charges);
  const paid = toCentavos(payment);
  const potential = Math.max(paid - overall, 0);
  const change = markedAsChange ? potential : 0;
  return {
    overallBalance: toPesos(overall),
    potentialOverpayment: toPesos(potential),
    recordedChange: toPesos(change),
    unclassifiedOverpayment: toPesos(potential - change),
    newBalance: toPesos(Math.max(overall - paid, 0)),
  };
}

/** Balde moves in 0.25 steps and may never go below zero. */
export function adjustBalde(current: number, delta: number): number {
  if (Math.abs(delta * 4 - Math.round(delta * 4)) > 1e-9) throw new RangeError('Use 0.25 increments');
  const next = Math.round((current + delta) * 4) / 4;
  if (next < 0) throw new RangeError('Balde cannot go negative');
  return next;
}

/** Reduction by 0.25 is allowed while the effective Balde order is above zero. */
export function canReduceBalde(currentTotal: number): boolean {
  return Math.round(currentTotal * 4) >= 1;
}

export function isValidBaldeInitialOrder(
  initialOrder: number | null,
  totalAdjustment: number,
): initialOrder is number {
  return initialOrder !== null && Math.round((initialOrder + totalAdjustment) * 4) >= 0;
}

export function stepBaldeAdjustment(
  input: {
    initialOrder: number;
    savedAdjustment?: number;
    draftAdjustment?: number;
  },
  delta: number,
): { draftAdjustment: number; totalAdjustment: number; totalQuantity: number } {
  const saved = input.savedAdjustment ?? 0;
  const draft = input.draftAdjustment ?? 0;
  const currentAdjustment = Math.round((saved + draft) * 4) / 4;
  const currentTotal = Math.round((input.initialOrder + currentAdjustment) * 4) / 4;
  const totalQuantity = adjustBalde(currentTotal, delta);
  const draftAdjustment = Math.round((draft + delta) * 4) / 4;
  const totalAdjustment = Math.round((saved + draftAdjustment) * 4) / 4;
  return { draftAdjustment, totalAdjustment, totalQuantity };
}

export function parseBaldeOrderInput(raw: string): number | null {
  const normalized = raw.trim().replace(',', '.');
  if (normalized === '') return 0;
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(normalized)) return null;
  const quantity = Number(normalized);
  return Number.isFinite(quantity) && quantity >= 0 && Number.isInteger(quantity * 4)
    ? quantity
    : null;
}

export function summarizeBaldeDistribution(items: Array<{ initialOrder: number; adjustment: number }>) {
  const initialTotal = items.reduce((total, item) => total + item.initialOrder, 0);
  const netAdjustment = items.reduce((total, item) => total + item.adjustment, 0);
  return {
    initialTotal,
    netAdjustment,
    surplus: Math.max(netAdjustment, 0),
    shortage: Math.max(-netAdjustment, 0),
    hasAdjustments: items.some((item) => item.adjustment !== 0),
  };
}

export type StockStatus = 'ok' | 'low' | 'out' | 'not_tracked';

/** Stock is derived from saved counts and sales in closed periods only. */
export function stockStatus(code: string, savedCount: number | null, threshold: number): StockStatus {
  if (!isStockTracked(code)) return 'not_tracked';
  if (savedCount === null) return 'ok';
  if (savedCount <= 0) return 'out';
  return savedCount <= threshold ? 'low' : 'ok';
}

/** (sum of Balde quantities × multiplier) + adder — separate from Sago pricing. */
export const soyaBeanSummary = (baldeQuantities: number[], multiplier: number, adder: number): number =>
  baldeQuantities.reduce((a, b) => a + b, 0) * multiplier + adder;

/** Period close: each unpaid closing balance becomes the next opening balance. */
export const carryForward = (closingBalance: number): number => Math.max(closingBalance, 0);
