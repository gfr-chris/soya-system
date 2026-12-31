'use client';
import {
  memo,
  useCallback,
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  useTransition,
  type DragEvent,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useRouter } from 'next/navigation';
import {
  canReduceBalde,
  computeAccount,
  isLedgerProductCode,
  isValidBaldeInitialOrder,
  lineAmount,
  parseBaldeOrderInput,
  stepBaldeAdjustment,
} from '@/lib/domain/ledger';
import { peso } from '@/lib/format';
import { toCsv } from '@/lib/csv';
import type { LedgerRow } from './data';
import { moveCustomerInOrder, orderLedgerRows, type LedgerSortMode } from './order';

type P = {
  id: string;
  code: string;
  name: string;
  pricing_mode: 'unit_price' | 'manual_amount';
  current_price: number | null;
  active?: boolean;
};

type CurrentLedgerSaveEntry = {
  accountId: string;
  values: Record<string, number>;
  payment: number;
  markChange: boolean;
  openingBalance?: number;
  baldeAdjustment?: number;
};

type HistoricalLedgerSaveEntry = {
  accountId: string;
  values: Record<string, number>;
  openingBalance?: number;
  paymentTotal?: number;
  markChange: boolean;
  baldeAdjustment?: number;
};

async function postLedgerSave(
  payload:
    | { mode: 'current'; entries: CurrentLedgerSaveEntry[] }
    | { mode: 'historical'; periodId: string; entries: HistoricalLedgerSaveEntry[] },
): Promise<{ error?: string }> {
  try {
    const response = await fetch('/api/ledger', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (response.redirected || !response.headers.get('content-type')?.includes('application/json')) {
      return { error: 'Your session has expired. Sign in again to save your ledger changes.' };
    }
    const data = await response.json() as { error?: string };
    if (!response.ok || data.error) {
      return { error: data.error ?? `Could not save ledger entries (HTTP ${response.status})` };
    }
    return {};
  } catch (error) {
    return { error: error instanceof Error ? error.message : 'Network error while saving ledger entries' };
  }
}
type D = {
  vals: Record<string, number>;
  payment: number;
  paymentTotal?: number;
  mark: boolean;
  opening?: number;
  baldeAdjustment?: number;
  baldeOrderInput?: string;
  charge?: number;
  chargeBaseRow?: LedgerRow;
  chargeBaseProducts?: P[];
};
type LedgerView = 'cards' | 'table';
type LedgerDensity = 'comfortable' | 'compact';
type QuickFilter = 'all' | 'due' | 'ordered' | 'dirty';
type BusyAction = { kind: 'row'; accountId: string } | { kind: 'all' } | null;
type ClearStep = 'fields' | 'customers' | null;
type ClearPreset = 'all' | 'leave_balances' | 'custom';
type ClearFieldChoices = { orders: boolean; balance: boolean; payment: boolean; change: boolean };

const ledgerPreferencesKey = 'soya-ledger-preferences-v1';
const emptyBalanceMap: ReadonlyMap<string, number> = new Map();
const baldeOrderInputError = 'Balde initial order must use 0.25 increments and cannot make the total negative.';
const quantityFormatter = new Intl.NumberFormat('en-PH', { maximumFractionDigits: 2 });

const labels: Record<string, string> = {
  cup_3oz: '3oz', cup_5oz: '5oz', cup_6oz: '6oz', cup_7oz: '7oz', cup_8oz: '8oz',
  cup_10oz: '10oz', sago: 'Sago', sugar: 'Sugar', bottle: 'Bottle',
  bottle_soya: 'Bot. w/Soya', tabo: 'Tabo',
};

const money = (amount: number) => peso(Math.round(amount * 100) / 100);
const quantity = (amount: number) => quantityFormatter.format(amount);
const inputValue = (amount: number) => amount || '';

function getProductVal(row: LedgerRow, draft: D | undefined, product: P): number {
  return draft?.vals[product.id] ?? row.items[product.id]?.value ?? 0;
}

function getOpeningBalance(row: LedgerRow, draft: D | undefined): number {
  return draft?.opening ?? row.opening;
}

function getAppliedPayment(row: LedgerRow, draft: D | undefined, isHistorical: boolean): number {
  return isHistorical ? draft?.paymentTotal ?? row.paid : row.paid + (draft?.payment ?? 0);
}

function getMarkedChange(row: LedgerRow, draft: D | undefined, isHistorical: boolean): boolean {
  return isHistorical ? draft?.mark ?? row.markedChange ?? false : draft?.mark ?? false;
}

function getBaldeAdjustment(row: LedgerRow, draft: D | undefined, baldeProduct: P | undefined): number {
  if (!baldeProduct) return 0;
  return Math.round(((row.items[baldeProduct.id]?.adjustment ?? 0) + (draft?.baldeAdjustment ?? 0)) * 4) / 4;
}

function getBaldeQuantity(row: LedgerRow, draft: D | undefined, baldeProduct: P | undefined): number {
  return baldeProduct
    ? Math.round((getProductVal(row, draft, baldeProduct) + getBaldeAdjustment(row, draft, baldeProduct)) * 4) / 4
    : 0;
}

function getBaldeOrderInput(row: LedgerRow, draft: D | undefined, baldeProduct: P): string {
  return draft?.baldeOrderInput ?? String(inputValue(getProductVal(row, draft, baldeProduct)));
}

function isBaldeOrderInvalid(row: LedgerRow, draft: D | undefined, baldeProduct: P | undefined): boolean {
  const raw = draft?.baldeOrderInput;
  if (raw === undefined || !baldeProduct) return false;
  const next = parseBaldeOrderInput(raw);
  return !isValidBaldeInitialOrder(next, getBaldeAdjustment(row, draft, baldeProduct));
}

function calculateRowCharges(row: LedgerRow, products: P[], draft?: D): number {
  const total = products.reduce((sum, product) => {
    const value = draft?.vals[product.id] ?? row.items[product.id]?.value ?? 0;
    const adjustment = product.code === 'balde'
      ? (row.items[product.id]?.adjustment ?? 0) + (draft?.baldeAdjustment ?? 0)
      : 0;
    const unitValue = value + adjustment;
    const price = row.items[product.id]?.price ?? Number(product.current_price);
    return sum + (product.pricing_mode === 'manual_amount'
      ? lineAmount({ mode: 'manual_amount', amount: unitValue })
      : lineAmount({ mode: 'unit_price', quantity: unitValue, unitPrice: price ?? 0 }));
  }, 0);
  return Math.round(total * 100) / 100;
}

function safeFilePart(value: string): string {
  return value.normalize('NFKD').replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 48) || 'ledger';
}

type SharedRowProps = {
  row: LedgerRow;
  draft: D | undefined;
  charges: number;
  baldeProduct: P | undefined;
  isHistorical: boolean;
  pending: boolean;
  isSaving: boolean;
  isSaved: boolean;
  isDragging: boolean;
  editingOrder: boolean;
  showOrderControls: boolean;
  canMoveUp: boolean;
  canMoveDown: boolean;
  onUpdateProduct: (row: LedgerRow, product: P, raw: string) => void;
  onUpdateOpening: (row: LedgerRow, raw: string) => void;
  onUpdatePayment: (row: LedgerRow, raw: string) => void;
  onPayFull: (row: LedgerRow, charges: number) => void;
  onToggleMarkChange: (row: LedgerRow) => void;
  onUpdateBaldeOrder: (row: LedgerRow, raw: string) => void;
  onStepBalde: (row: LedgerRow, delta: number) => void;
  onSaveRow: (row: LedgerRow) => void;
  onDiscardRow: (row: LedgerRow) => void;
  onDragStartCustomer: (event: DragEvent<HTMLButtonElement>, customerId: string) => void;
  onDragEndCustomer: () => void;
  onDropCustomer: (event: DragEvent<HTMLElement>, targetId: string) => void;
  onMoveStep: (customerId: string, direction: -1 | 1) => void;
};

function OrderControls({
  row,
  canMoveUp,
  canMoveDown,
  onDragStartCustomer,
  onDragEndCustomer,
  onMoveStep,
}: Pick<SharedRowProps, 'row' | 'canMoveUp' | 'canMoveDown' | 'onDragStartCustomer' | 'onDragEndCustomer' | 'onMoveStep'>) {
  return (
    <span className="ledger-order-controls">
      <button
        type="button"
        className="ledger-drag-handle"
        draggable
        aria-label={`Drag to reorder ${row.name}`}
        title="Drag to reorder"
        onDragStart={(event) => onDragStartCustomer(event, row.customerId)}
        onDragEnd={onDragEndCustomer}
      >
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="5" cy="3" r="1" /><circle cx="11" cy="3" r="1" />
          <circle cx="5" cy="8" r="1" /><circle cx="11" cy="8" r="1" />
          <circle cx="5" cy="13" r="1" /><circle cx="11" cy="13" r="1" />
        </svg>
      </button>
      <button
        type="button"
        className="ledger-order-step"
        aria-label={`Move ${row.name} up`}
        disabled={!canMoveUp}
        onClick={() => onMoveStep(row.customerId, -1)}
      >↑</button>
      <button
        type="button"
        className="ledger-order-step"
        aria-label={`Move ${row.name} down`}
        disabled={!canMoveDown}
        onClick={() => onMoveStep(row.customerId, 1)}
      >↓</button>
    </span>
  );
}

function BaldeStepButtons({
  row,
  distributed,
  invalidOrder,
  pending,
  onStepBalde,
}: {
  row: LedgerRow;
  distributed: number;
  invalidOrder: boolean;
  pending: boolean;
  onStepBalde: (row: LedgerRow, delta: number) => void;
}) {
  return (
    <span className="balde-step-buttons">
      <button
        type="button"
        className="balde-step-decrease"
        aria-label={`Decrease distributed Balde order for ${row.name}`}
        title="Reduce the current order by 0.25; the initial order stays unchanged"
        disabled={pending || invalidOrder || !canReduceBalde(distributed)}
        onClick={() => onStepBalde(row, -0.25)}
      >−</button>
      <button
        type="button"
        className="balde-step-increase"
        aria-label={`Increase distributed Balde order for ${row.name}`}
        title="Increase the current order by 0.25; the initial order stays unchanged"
        disabled={pending || invalidOrder}
        onClick={() => onStepBalde(row, 0.25)}
      >+</button>
    </span>
  );
}

const LedgerCustomerCard = memo(function LedgerCustomerCard({
  row,
  draft,
  charges,
  baldeProduct,
  otherProducts,
  isHistorical,
  pending,
  isSaving,
  isSaved,
  isDragging,
  editingOrder,
  showOrderControls,
  canMoveUp,
  canMoveDown,
  onUpdateProduct,
  onUpdateOpening,
  onUpdatePayment,
  onPayFull,
  onToggleMarkChange,
  onUpdateBaldeOrder,
  onStepBalde,
  onSaveRow,
  onDiscardRow,
  onDragStartCustomer,
  onDragEndCustomer,
  onDropCustomer,
  onMoveStep,
}: SharedRowProps & { otherProducts: P[] }) {
  const previousBalance = getOpeningBalance(row, draft);
  const appliedPayment = getAppliedPayment(row, draft, isHistorical);
  const markedChange = getMarkedChange(row, draft, isHistorical);
  const account = computeAccount({
    previousBalance,
    charges,
    payment: appliedPayment,
    markedAsChange: markedChange,
  });
  const paymentOverage = isHistorical
    ? account.potentialOverpayment
    : Math.max(account.potentialOverpayment - Math.max(row.paid - account.overallBalance, 0), 0);
  const remainingUnpaid = isHistorical
    ? account.overallBalance
    : Math.max(Math.round((account.overallBalance - row.paid) * 100) / 100, 0);
  const canPayFull = account.newBalance > 0 && remainingUnpaid > 0;
  const baldeTotal = getBaldeQuantity(row, draft, baldeProduct);
  const baldeAdjustment = getBaldeAdjustment(row, draft, baldeProduct);
  const baldeInvalid = isBaldeOrderInvalid(row, draft, baldeProduct);
  const baldeUnitPrice = baldeProduct
    ? row.items[baldeProduct.id]?.price ?? baldeProduct.current_price
    : null;

  return (
    <article
      className={`ledger-customer-card${draft ? ' has-draft' : ''}${isDragging ? ' is-dragging' : ''}`}
      onDragOver={editingOrder ? (event) => event.preventDefault() : undefined}
      onDrop={editingOrder ? (event) => onDropCustomer(event, row.customerId) : undefined}
    >
      <header className="ledger-customer-heading">
        <div className="ledger-customer-title">
          {showOrderControls && (
            <OrderControls
              row={row}
              canMoveUp={canMoveUp}
              canMoveDown={canMoveDown}
              onDragStartCustomer={onDragStartCustomer}
              onDragEndCustomer={onDragEndCustomer}
              onMoveStep={onMoveStep}
            />
          )}
          <h2>{row.name}</h2>
        </div>
        <label className="ledger-opening-field">
          <span>Previous balance</span>
          <span className="ledger-money-input">
            <span>₱</span>
            <input
              className="inp"
              type="number"
              min={0}
              step={0.01}
              inputMode="decimal"
              aria-label={`Previous balance for ${row.name}`}
              value={inputValue(previousBalance)}
              disabled={pending}
              onChange={(event) => onUpdateOpening(row, event.target.value)}
            />
          </span>
        </label>
      </header>
      <div className="ledger-product-grid">
        {baldeProduct && (
          <div className="ledger-product-field">
            <span>Balde <small>{money(baldeUnitPrice ?? 0)} / unit</small></span>
            <span className="balde-input-wrap">
              <span className="balde-order-caption">Initial order (N)</span>
              <input
                className="inp balde-initial-input"
                type="text"
                inputMode="decimal"
                aria-label={`Initial Balde order for ${row.name}`}
                value={getBaldeOrderInput(row, draft, baldeProduct)}
                aria-invalid={baldeInvalid || undefined}
                disabled={pending}
                onChange={(event) => onUpdateBaldeOrder(row, event.target.value)}
              />
              <BaldeStepButtons
                row={row}
                distributed={baldeTotal}
                invalidOrder={baldeInvalid}
                pending={pending}
                onStepBalde={onStepBalde}
              />
              <div className="balde-adjustment-line">
                <span className="balde-adjustment-summary">
                  Adj n: {baldeAdjustment > 0 ? '+' : ''}{quantity(baldeAdjustment)}
                </span>
                <span className="balde-adjustment-summary">New order (N+n): {quantity(baldeTotal)}</span>
              </div>
            </span>
          </div>
        )}
        {otherProducts.map((product) => (
          <label className="ledger-product-field" key={product.id}>
            <span>{labels[product.code] ?? product.name}{product.code === 'sago' && <small>peso amount</small>}</span>
            <input
              className="inp"
              type="number"
              min={0}
              inputMode="decimal"
              step={product.pricing_mode === 'manual_amount' ? 0.01 : 1}
              aria-label={product.code === 'sago' ? `Sago amount in pesos for ${row.name}` : `${product.name} for ${row.name}`}
              value={inputValue(getProductVal(row, draft, product))}
              placeholder="0"
              disabled={pending}
              onChange={(event) => onUpdateProduct(row, product, event.target.value)}
            />
          </label>
        ))}
      </div>
      <footer className="ledger-customer-summary">
        <div><span>Current sales</span><strong className="current-total">{money(charges)}</strong></div>
        <div><span>Overall balance</span><strong>{money(account.overallBalance)}</strong></div>
        <div className="ledger-payment-field">
          <div className="ledger-payment-label-row">
            <span>{isHistorical ? 'Day payment total' : 'Payment'}</span>
            {canPayFull && (
              <button
                type="button"
                className="ledger-pay-full-btn"
                disabled={pending}
                title={`Fill exact balance due (${money(remainingUnpaid)})`}
                onClick={() => onPayFull(row, charges)}
              >Pay full</button>
            )}
          </div>
          <input
            className="inp"
            type="number"
            min={0}
            step={0.01}
            inputMode="decimal"
            placeholder="0"
            aria-label={`Payment for ${row.name}`}
            value={inputValue(isHistorical ? appliedPayment : draft?.payment ?? 0)}
            disabled={pending}
            onChange={(event) => onUpdatePayment(row, event.target.value)}
          />
        </div>
        <div className="ledger-change-field">
          <span>Change</span>
          {paymentOverage > 0 && (isHistorical ? appliedPayment > 0 : (draft?.payment ?? 0) > 0)
            ? (
              <button
                type="button"
                className={`btn${markedChange ? ' marked-change' : ' sec'}`}
                disabled={pending}
                onClick={() => onToggleMarkChange(row)}
              >
                {markedChange ? `✓ ${money(paymentOverage)}` : `Mark ${money(paymentOverage)}`}
              </button>
            )
            : account.unclassifiedOverpayment > 0
              ? <strong>{money(account.unclassifiedOverpayment)} unclassified</strong>
              : <strong>—</strong>}
        </div>
        <div>
          <span>New balance</span>
          <strong className={`new-balance${account.newBalance > 0 ? ' balance-owed' : ''}`}>{money(account.newBalance)}</strong>
        </div>
        <div className="ledger-row-actions ledger-row-save">
          {draft && (
            <button
              type="button"
              className="btn sec ledger-row-undo"
              disabled={pending}
              title={`Discard unsaved changes for ${row.name}`}
              onClick={() => onDiscardRow(row)}
            >Undo</button>
          )}
          <button
            type="button"
            className="btn"
            disabled={(!draft && !isSaved) || pending}
            aria-busy={isSaving || undefined}
            onClick={() => onSaveRow(row)}
          >
            {isSaving ? 'Saving…' : isSaved ? 'Saved' : 'Save'}
          </button>
        </div>
      </footer>
    </article>
  );
});

const LedgerCustomerTableRow = memo(function LedgerCustomerTableRow({
  row,
  draft,
  charges,
  products,
  baldeProduct,
  isHistorical,
  pending,
  isSaving,
  isSaved,
  isDragging,
  editingOrder,
  showOrderControls,
  canMoveUp,
  canMoveDown,
  onUpdateProduct,
  onUpdateOpening,
  onUpdatePayment,
  onPayFull,
  onToggleMarkChange,
  onUpdateBaldeOrder,
  onStepBalde,
  onSaveRow,
  onDiscardRow,
  onDragStartCustomer,
  onDragEndCustomer,
  onDropCustomer,
  onMoveStep,
}: SharedRowProps & { products: P[] }) {
  const previousBalance = getOpeningBalance(row, draft);
  const appliedPayment = getAppliedPayment(row, draft, isHistorical);
  const markedChange = getMarkedChange(row, draft, isHistorical);
  const account = computeAccount({
    previousBalance,
    charges,
    payment: appliedPayment,
    markedAsChange: markedChange,
  });
  const baldeAdjustment = getBaldeAdjustment(row, draft, baldeProduct);
  const baldeTotal = getBaldeQuantity(row, draft, baldeProduct);
  const baldeInvalid = isBaldeOrderInvalid(row, draft, baldeProduct);
  const paymentOverage = isHistorical
    ? account.potentialOverpayment
    : Math.max(account.potentialOverpayment - Math.max(row.paid - account.overallBalance, 0), 0);
  const remainingUnpaid = isHistorical
    ? account.overallBalance
    : Math.max(Math.round((account.overallBalance - row.paid) * 100) / 100, 0);
  const canPayFull = account.newBalance > 0 && remainingUnpaid > 0;

  return (
    <tr
      className={`${draft ? 'has-draft ' : ''}${isDragging ? 'is-dragging' : ''}`.trim() || undefined}
      onDragOver={editingOrder ? (event) => event.preventDefault() : undefined}
      onDrop={editingOrder ? (event) => onDropCustomer(event, row.customerId) : undefined}
    >
      <th scope="row">
        <div className="ledger-table-customer">
          {showOrderControls && (
            <OrderControls
              row={row}
              canMoveUp={canMoveUp}
              canMoveDown={canMoveDown}
              onDragStartCustomer={onDragStartCustomer}
              onDragEndCustomer={onDragEndCustomer}
              onMoveStep={onMoveStep}
            />
          )}
          <span className="ledger-customer-name">{row.name}</span>
        </div>
      </th>
      {products.map((product) => (
        <td key={product.id}>
          {product.code === 'balde'
            ? (
              <div className="ledger-balde-table-control">
                <span className="balde-order-caption" title="Initial Balde order (N)">Initial N</span>
                <input
                  className="inp ledger-table-input balde-initial-input"
                  type="text"
                  inputMode="decimal"
                  data-col-key={`product:${product.id}`}
                  aria-label={`Initial Balde order for ${row.name}`}
                  value={getBaldeOrderInput(row, draft, product)}
                  aria-invalid={baldeInvalid || undefined}
                  onChange={(event) => onUpdateBaldeOrder(row, event.target.value)}
                  disabled={pending}
                />
                <BaldeStepButtons
                  row={row}
                  distributed={baldeTotal}
                  invalidOrder={baldeInvalid}
                  pending={pending}
                  onStepBalde={onStepBalde}
                />
                <div className="balde-adjustment-line">
                  <span className="balde-adjustment-summary">
                    Adj n: {baldeAdjustment > 0 ? '+' : ''}{quantity(baldeAdjustment)}
                  </span>
                  <span className="balde-adjustment-summary" title="New distributed order (N+n)">N+n: {quantity(baldeTotal)}</span>
                </div>
              </div>
            )
            : (
              <input
                className="inp ledger-table-input"
                type="number"
                min={0}
                step={product.pricing_mode === 'manual_amount' ? 0.01 : 1}
                inputMode="decimal"
                data-col-key={`product:${product.id}`}
                aria-label={`${labels[product.code] ?? product.name} for ${row.name}`}
                value={inputValue(getProductVal(row, draft, product))}
                onChange={(event) => onUpdateProduct(row, product, event.target.value)}
                disabled={pending}
              />
            )}
        </td>
      ))}
      <td className="ledger-table-money">{money(charges)}</td>
      <td>
        <input
          className="inp ledger-table-input"
          type="number"
          min={0}
          step={0.01}
          inputMode="decimal"
          data-col-key="opening"
          aria-label={`Previous balance for ${row.name}`}
          value={inputValue(previousBalance)}
          disabled={pending}
          onChange={(event) => onUpdateOpening(row, event.target.value)}
        />
      </td>
      <td className="ledger-table-money">{money(account.overallBalance)}</td>
      <td>
        <div className="ledger-table-payment-cell">
          <input
            className="inp ledger-table-input"
            type="number"
            min={0}
            step={0.01}
            inputMode="decimal"
            data-col-key="payment"
            aria-label={`Payment for ${row.name}`}
            value={inputValue(isHistorical ? appliedPayment : draft?.payment ?? 0)}
            disabled={pending}
            onChange={(event) => onUpdatePayment(row, event.target.value)}
          />
          {canPayFull && (
            <button
              type="button"
              className="ledger-pay-full-btn"
              disabled={pending}
              title={`Fill exact balance due (${money(remainingUnpaid)})`}
              onClick={() => onPayFull(row, charges)}
            >Full</button>
          )}
        </div>
      </td>
      <td className="ledger-table-money">
        {paymentOverage > 0 && (isHistorical ? appliedPayment > 0 : (draft?.payment ?? 0) > 0)
          ? (
            <button
              type="button"
              className={`btn${markedChange ? ' marked-change' : ' sec'}`}
              disabled={pending}
              onClick={() => onToggleMarkChange(row)}
            >
              {markedChange ? `✓ ${money(paymentOverage)}` : `Mark ${money(paymentOverage)}`}
            </button>
          )
          : account.unclassifiedOverpayment > 0
            ? <span>{money(account.unclassifiedOverpayment)} unclassified</span>
            : '—'}
      </td>
      <td className={`ledger-table-money${account.newBalance > 0 ? ' balance-owed' : ''}`}>{money(account.newBalance)}</td>
      <td>
        <div className="ledger-table-row-actions">
          <button
            type="button"
            className="btn ledger-table-save"
            disabled={(!draft && !isSaved) || pending}
            aria-busy={isSaving || undefined}
            onClick={() => onSaveRow(row)}
          >
            {isSaving ? 'Saving…' : isSaved ? 'Saved' : 'Save'}
          </button>
          {draft && (
            <button
              type="button"
              className="btn sec ledger-table-undo"
              disabled={pending}
              title={`Discard unsaved changes for ${row.name}`}
              onClick={() => onDiscardRow(row)}
            >Undo</button>
          )}
        </div>
      </td>
    </tr>
  );
});

export default function LedgerGrid({ products: rawProducts, rows, mode = 'current', periodId, periodLabel = 'ledger', showFormula = true }: {
  products: P[];
  rows: LedgerRow[];
  mode?: 'current' | 'historical';
  periodId?: string;
  periodLabel?: string;
  showFormula?: boolean;
}) {
  const router = useRouter();
  const [d, setD] = useState<Record<string, D>>({});
  const [msg, setMsg] = useState('');
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [quickFilter, setQuickFilter] = useState<QuickFilter>('all');
  const [view, setView] = useState<LedgerView>('cards');
  const [density, setDensity] = useState<LedgerDensity>('comfortable');
  const [sortMode, setSortMode] = useState<LedgerSortMode>('name');
  const [editingOrder, setEditingOrder] = useState(false);
  const [customOrder, setCustomOrder] = useState<string[]>([]);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [draggingCustomer, setDraggingCustomer] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [savedAccountId, setSavedAccountId] = useState<string | null>(null);
  const [clearStep, setClearStep] = useState<ClearStep>(null);
  const [clearPreset, setClearPreset] = useState<ClearPreset>('leave_balances');
  const [clearFieldChoices, setClearFieldChoices] = useState<ClearFieldChoices>({ orders: false, balance: false, payment: false, change: false });
  const [clearAudience, setClearAudience] = useState<'all' | 'selected'>('all');
  const [clearCustomerSelection, setClearCustomerSelection] = useState<Set<string>>(() => new Set());
  const [clearCustomerSearch, setClearCustomerSearch] = useState('');
  const [clearError, setClearError] = useState('');
  const [navigationGuardOpen, setNavigationGuardOpen] = useState(false);
  const [pendingNavigation, setPendingNavigation] = useState<string | null>(null);
  const [navigationError, setNavigationError] = useState('');
  const [pending, start] = useTransition();
  const [hasHorizontalOverflow, setHasHorizontalOverflow] = useState(false);
  const [topbarOffset, setTopbarOffset] = useState(68);
  const tableScrollRef = useRef<HTMLDivElement>(null);
  const stickyHeaderRef = useRef<HTMLDivElement>(null);
  const syncStickyPositionRef = useRef<(() => void) | null>(null);
  const bottomScrollRef = useRef<HTMLDivElement>(null);
  const bottomScrollContentRef = useRef<HTMLDivElement>(null);
  const clearFieldsButtonRef = useRef<HTMLButtonElement>(null);
  const pendingFormRef = useRef<HTMLFormElement | null>(null);
  const pendingSubmitterRef = useRef<HTMLElement | null>(null);
  const allowFormSubmitRef = useRef(false);
  const allowLeaveRef = useRef(false);
  const isHistorical = mode === 'historical';
  const dirtyCount = Object.keys(d).length;
  const dirty = dirtyCount > 0;

  const products = useMemo(() => rawProducts.filter((p) => isLedgerProductCode(p.code)), [rawProducts]);
  const baldeProduct = useMemo(() => products.find((p) => p.code === 'balde'), [products]);
  const otherProducts = useMemo(() => products.filter((p) => p.code !== 'balde'), [products]);

  useEffect(() => {
    const topbar = document.querySelector<HTMLElement>('.topbar');
    const updateOffset = () => setTopbarOffset(topbar?.getBoundingClientRect().bottom ?? 0);
    updateOffset();
    window.addEventListener('resize', updateOffset);
    const observer = topbar && typeof ResizeObserver !== 'undefined' ? new ResizeObserver(updateOffset) : null;
    if (topbar) observer?.observe(topbar);
    return () => {
      window.removeEventListener('resize', updateOffset);
      observer?.disconnect();
    };
  }, []);

  useEffect(() => {
    try {
      const saved = window.localStorage.getItem(ledgerPreferencesKey);
      if (saved) {
        const preferences: unknown = JSON.parse(saved);
        if (typeof preferences !== 'object' || preferences === null || Array.isArray(preferences)) {
          throw new Error('Saved ledger preferences have an invalid format');
        }
        const value = preferences as Record<string, unknown>;
        if (value.view === 'cards' || value.view === 'table') setView(value.view);
        else setView(window.matchMedia('(max-width: 760px)').matches ? 'cards' : 'table');
        if (value.density === 'compact' || value.density === 'comfortable') setDensity(value.density);
        if (value.sortMode === 'name' || value.sortMode === 'custom'
          || value.sortMode === 'balance_high' || value.sortMode === 'balance_low') {
          setSortMode(value.sortMode);
        }
        if (Array.isArray(value.customOrder) && value.customOrder.every((id) => typeof id === 'string')) {
          setCustomOrder(value.customOrder);
        }
      } else setView(window.matchMedia('(max-width: 760px)').matches ? 'cards' : 'table');
    } catch (error) {
      setMsg(error instanceof Error ? `Could not load saved ledger preferences: ${error.message}` : 'Could not load saved ledger preferences');
    } finally {
      setPreferencesLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    try {
      window.localStorage.setItem(ledgerPreferencesKey, JSON.stringify({ view, density, sortMode, customOrder }));
    } catch (error) {
      setMsg(error instanceof Error ? `Could not save ledger preferences: ${error.message}` : 'Could not save ledger preferences');
    }
  }, [preferencesLoaded, view, density, sortMode, customOrder]);

  useEffect(() => {
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => {
      if (allowLeaveRef.current) return;
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  useEffect(() => {
    if (!dirty) return;
    const currentUrl = window.location.href;
    const currentHistoryState = window.history.state;
    const onClick = (event: MouseEvent) => {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element)) return;
      const anchor = event.target.closest<HTMLAnchorElement>('a[href]');
      if (!anchor || anchor.hasAttribute('download') || (anchor.target && anchor.target.toLowerCase() !== '_self')) return;
      let target: URL;
      try { target = new URL(anchor.href, window.location.href); } catch { return; }
      if (target.origin !== window.location.origin
        || (target.pathname === window.location.pathname && target.search === window.location.search)) return;
      event.preventDefault();
      event.stopPropagation();
      pendingFormRef.current = null;
      pendingSubmitterRef.current = null;
      setPendingNavigation(`${target.pathname}${target.search}${target.hash}`);
      setNavigationError('');
      setNavigationGuardOpen(true);
    };
    const onPopState = (event: PopStateEvent) => {
      if (allowLeaveRef.current) return;
      const destination = window.location.href;
      if (destination === currentUrl) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      window.history.pushState(currentHistoryState, '', currentUrl);
      const target = new URL(destination);
      pendingFormRef.current = null;
      pendingSubmitterRef.current = null;
      setPendingNavigation(`${target.pathname}${target.search}${target.hash}`);
      setNavigationError('');
      setNavigationGuardOpen(true);
    };
    const onSubmit = (event: SubmitEvent) => {
      if (allowFormSubmitRef.current) { allowFormSubmitRef.current = false; return; }
      const form = event.target;
      if (!(form instanceof HTMLFormElement)) return;
      event.preventDefault();
      event.stopPropagation();
      pendingFormRef.current = form;
      pendingSubmitterRef.current = event.submitter instanceof HTMLElement ? event.submitter : null;
      setPendingNavigation(null);
      setNavigationError('');
      setNavigationGuardOpen(true);
    };
    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    window.addEventListener('popstate', onPopState, true);
    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      window.removeEventListener('popstate', onPopState, true);
    };
  }, [dirty]);

  const savedRowCharges = useMemo(
    () => new Map(rows.map((row) => [row.accountId, calculateRowCharges(row, products)])),
    [rows, products],
  );

  const rowCharges = useMemo(() => new Map(rows.map((row) => {
    const draft = d[row.accountId];
    const hasChargeDraft = draft && (Object.keys(draft.vals).length > 0 || draft.baldeAdjustment !== undefined);
    const charge = draft?.charge !== undefined && draft.chargeBaseRow === row && draft.chargeBaseProducts === products
      ? draft.charge
      : hasChargeDraft ? calculateRowCharges(row, products, draft) : savedRowCharges.get(row.accountId) ?? 0;
    return [row.accountId, charge];
  })), [rows, products, d, savedRowCharges]);

  const ledgerTotals = useMemo(() => {
    const balances = new Map<string, number>();
    const dueAccounts = new Set<string>();
    const orderedAccounts = new Set<string>();
    const needsBalanceOrder = sortMode === 'balance_high' || sortMode === 'balance_low';
    const totals = rows.reduce((summary, row) => {
      const draft = d[row.accountId];
      const openingBalance = getOpeningBalance(row, draft);
      const payment = getAppliedPayment(row, draft, isHistorical);
      const charges = rowCharges.get(row.accountId) ?? 0;
      const account = computeAccount({
        previousBalance: openingBalance,
        charges,
        payment,
        markedAsChange: getMarkedChange(row, draft, isHistorical),
      });
      if (needsBalanceOrder) balances.set(row.customerId, account.newBalance);
      if (account.newBalance > 0) dueAccounts.add(row.accountId);
      if (charges > 0) orderedAccounts.add(row.accountId);
      summary.sales += charges;
      summary.payments += payment;
      summary.previous += openingBalance;
      summary.outstanding += account.newBalance;
      if (baldeProduct) {
        summary.initialBalde += getProductVal(row, draft, baldeProduct);
        const adjustment = getBaldeAdjustment(row, draft, baldeProduct);
        summary.baldeAdjustment += adjustment;
        summary.hasBaldeAdjustments ||= adjustment !== 0;
      }
      return summary;
    }, { sales: 0, payments: 0, previous: 0, outstanding: 0, initialBalde: 0, baldeAdjustment: 0, hasBaldeAdjustments: false });
    const baldeDistribution = {
      initialTotal: totals.initialBalde,
      netAdjustment: totals.baldeAdjustment,
      surplus: Math.max(totals.baldeAdjustment, 0),
      shortage: Math.max(-totals.baldeAdjustment, 0),
      hasAdjustments: totals.hasBaldeAdjustments,
    };
    return {
      ...totals,
      baldeDistribution,
      dueAccounts,
      orderedAccounts,
      balanceByCustomer: needsBalanceOrder ? balances : emptyBalanceMap,
    };
  }, [rows, rowCharges, d, isHistorical, baldeProduct, sortMode]);

  const balanceByCustomer = ledgerTotals.balanceByCustomer;
  const orderedRows = useMemo(
    () => orderLedgerRows(rows, sortMode, customOrder, balanceByCustomer),
    [rows, sortMode, customOrder, balanceByCustomer],
  );

  const visibleRows = useMemo(() => {
    const normalizedQuery = deferredQuery.trim().toLocaleLowerCase();
    return orderedRows.filter((row) => {
      if (normalizedQuery && !row.name.toLocaleLowerCase().includes(normalizedQuery)) return false;
      if (quickFilter === 'due') return ledgerTotals.dueAccounts.has(row.accountId);
      if (quickFilter === 'ordered') return ledgerTotals.orderedAccounts.has(row.accountId);
      if (quickFilter === 'dirty') return Boolean(d[row.accountId]);
      return true;
    });
  }, [orderedRows, deferredQuery, quickFilter, ledgerTotals.dueAccounts, ledgerTotals.orderedAccounts, d]);

  const visibleClearCustomers = useMemo(() => {
    const search = clearCustomerSearch.trim().toLocaleLowerCase();
    if (!search) return rows;
    return rows.filter((row) => row.name.toLocaleLowerCase().includes(search));
  }, [rows, clearCustomerSearch]);

  useEffect(() => {
    if (view !== 'table') return;
    const tableScroll = tableScrollRef.current;
    const stickyHeader = stickyHeaderRef.current;
    const bottomScroll = bottomScrollRef.current;
    const bottomContent = bottomScrollContentRef.current;
    if (!tableScroll) return;

    let rafId: number | null = null;

    const positionStickyHeaderNow = () => {
      rafId = null;
      if (!stickyHeader) return;
      const sourceTable = tableScroll.querySelector('table');
      const sourceHead = sourceTable?.tHead;
      const stickyInner = stickyHeader.firstElementChild as HTMLDivElement | null;
      if (!sourceTable || !sourceHead || !stickyInner) return;
      const sourceRect = sourceHead.getBoundingClientRect();
      const tableRect = sourceTable.getBoundingClientRect();
      const scrollRect = tableScroll.getBoundingClientRect();
      const topbarBottom = document.querySelector<HTMLElement>('.topbar')?.getBoundingClientRect().bottom ?? 0;
      const stickyTop = Math.max(topbarBottom, 0);
      const headerHeight = sourceRect.height;
      const isPastHeader = sourceRect.top < stickyTop;
      const isTableStillVisible = tableRect.bottom > stickyTop + headerHeight;
      const stickyTable = stickyInner.querySelector('table');
      if (stickyTable) stickyTable.style.transform = `translateX(${-tableScroll.scrollLeft}px)`;
      stickyHeader.style.left = `${scrollRect.left + tableScroll.clientLeft}px`;
      stickyHeader.style.top = `${stickyTop}px`;
      stickyHeader.style.width = `${tableScroll.clientWidth}px`;
      stickyHeader.style.height = `${headerHeight}px`;
      stickyHeader.classList.toggle('is-visible', isPastHeader && isTableStillVisible);
    };

    const schedulePositionStickyHeader = () => {
      if (rafId !== null) return;
      rafId = window.requestAnimationFrame(positionStickyHeaderNow);
    };

    const syncStickyHeader = () => {
      if (!stickyHeader) return;
      const sourceTable = tableScroll.querySelector('table');
      const sourceHead = sourceTable?.tHead;
      const stickyInner = stickyHeader.firstElementChild as HTMLDivElement | null;
      if (!sourceTable || !sourceHead || !stickyInner) return;

      const clonedHead = sourceHead.cloneNode(true) as HTMLTableSectionElement;
      clonedHead.setAttribute('aria-hidden', 'true');
      clonedHead.querySelectorAll<HTMLButtonElement>('button').forEach((button) => { button.tabIndex = -1; });
      const stickyTable = document.createElement('table');
      stickyTable.className = 'ledger-grid-table';
      stickyTable.setAttribute('aria-hidden', 'true');
      stickyTable.style.width = `${sourceTable.getBoundingClientRect().width}px`;
      stickyTable.append(clonedHead);
      Array.from(clonedHead.rows[0]?.cells ?? []).forEach((cell, index) => {
        const sourceCell = sourceHead.rows[0]?.cells[index];
        if (sourceCell) (cell as HTMLElement).style.width = `${sourceCell.getBoundingClientRect().width}px`;
      });
      stickyInner.replaceChildren(stickyTable);
      positionStickyHeaderNow();
    };

    const onStickyHeaderClick = (event: MouseEvent) => {
      if ((event.target as HTMLElement).closest('[data-sort-balance]')) {
        setSortMode((current) => current === 'balance_high' ? 'balance_low' : 'balance_high');
        setEditingOrder(false);
      }
    };

    const updateScrollWidth = () => {
      const overflowing = tableScroll.scrollWidth > tableScroll.clientWidth;
      setHasHorizontalOverflow(overflowing);
      if (bottomContent) {
        bottomContent.style.width = `${Math.max(tableScroll.scrollWidth, tableScroll.clientWidth)}px`;
      }
      syncStickyHeader();
    };

    const syncBottomFromTable = () => {
      if (bottomScroll && bottomScroll.scrollLeft !== tableScroll.scrollLeft) {
        bottomScroll.scrollLeft = tableScroll.scrollLeft;
      }
      schedulePositionStickyHeader();
    };

    const syncTableFromBottom = () => {
      if (bottomScroll && tableScroll.scrollLeft !== bottomScroll.scrollLeft) {
        tableScroll.scrollLeft = bottomScroll.scrollLeft;
      }
      schedulePositionStickyHeader();
    };

    const pageStack = tableScroll.closest<HTMLElement>('.page-stack');
    const postEnterTimer = window.setTimeout(updateScrollWidth, 260);
    syncStickyPositionRef.current = schedulePositionStickyHeader;
    updateScrollWidth();
    tableScroll.addEventListener('scroll', syncBottomFromTable, { passive: true });
    bottomScroll?.addEventListener('scroll', syncTableFromBottom, { passive: true });
    stickyHeader?.addEventListener('click', onStickyHeaderClick);
    pageStack?.addEventListener('animationend', updateScrollWidth);
    window.addEventListener('resize', updateScrollWidth);
    window.addEventListener('scroll', schedulePositionStickyHeader, { passive: true });
    const resizeObserver = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(updateScrollWidth);
    resizeObserver?.observe(tableScroll);
    const table = tableScroll.querySelector('table');
    if (table) resizeObserver?.observe(table);

    return () => {
      window.clearTimeout(postEnterTimer);
      if (rafId !== null) window.cancelAnimationFrame(rafId);
      tableScroll.removeEventListener('scroll', syncBottomFromTable);
      bottomScroll?.removeEventListener('scroll', syncTableFromBottom);
      stickyHeader?.removeEventListener('click', onStickyHeaderClick);
      pageStack?.removeEventListener('animationend', updateScrollWidth);
      window.removeEventListener('resize', updateScrollWidth);
      window.removeEventListener('scroll', schedulePositionStickyHeader);
      resizeObserver?.disconnect();
      syncStickyPositionRef.current = null;
    };
  }, [view, products, visibleRows.length, hasHorizontalOverflow, sortMode, isHistorical]);

  useEffect(() => {
    syncStickyPositionRef.current?.();
  }, [dirty, topbarOffset, view]);

  const paymentTotalDraft = (r: LedgerRow, draft: D) => {
    if (draft.paymentTotal !== undefined) return draft.paymentTotal;
    return draft.mark !== (r.markedChange ?? false) ? r.paid : undefined;
  };

  // Ref mirroring latest state for permanently stable memoized row callbacks
  const latestRef = useRef({
    d,
    products,
    baldeProduct,
    isHistorical,
    periodId,
    editingOrder,
    draggingCustomer,
    orderedRows,
    visibleRows,
    customOrder,
  });
  latestRef.current = {
    d,
    products,
    baldeProduct,
    isHistorical,
    periodId,
    editingOrder,
    draggingCustomer,
    orderedRows,
    visibleRows,
    customOrder,
  };

  const editRow = useCallback((r: LedgerRow, f: (x: D) => D) => {
    const { products: currentProducts, isHistorical: hist } = latestRef.current;
    setMsg('');
    setSavedAccountId(null);
    setD((s) => {
      const current = s[r.accountId] ?? { vals: {}, payment: 0, mark: hist ? r.markedChange ?? false : false };
      const next = f(current);
      if (next.vals !== current.vals || next.baldeAdjustment !== current.baldeAdjustment) {
        next.charge = calculateRowCharges(r, currentProducts, next);
        next.chargeBaseRow = r;
        next.chargeBaseProducts = currentProducts;
      }
      return { ...s, [r.accountId]: next };
    });
  }, []);

  const handleUpdateProduct = useCallback((r: LedgerRow, p: P, raw: string) => {
    const next = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(next) || next < 0) return;
    editRow(r, (s) => ({ ...s, vals: { ...s.vals, [p.id]: next } }));
  }, [editRow]);

  const handleUpdateOpening = useCallback((r: LedgerRow, raw: string) => {
    const next = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(next) || next < 0) return;
    editRow(r, (s) => ({ ...s, opening: next }));
  }, [editRow]);

  const handleUpdatePayment = useCallback((r: LedgerRow, raw: string) => {
    const next = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(next) || next < 0) return;
    const { isHistorical: hist } = latestRef.current;
    editRow(r, (s) => hist ? ({ ...s, paymentTotal: next }) : ({ ...s, payment: next }));
  }, [editRow]);

  const handlePayFull = useCallback((r: LedgerRow, charges: number) => {
    const { d: drafts, isHistorical: hist } = latestRef.current;
    const draft = drafts[r.accountId];
    const openingBalance = getOpeningBalance(r, draft);
    const overall = Math.round((openingBalance + charges) * 100) / 100;
    if (hist) {
      editRow(r, (s) => ({ ...s, paymentTotal: overall, mark: false }));
    } else {
      const remaining = Math.max(Math.round((overall - r.paid) * 100) / 100, 0);
      editRow(r, (s) => ({ ...s, payment: remaining, mark: false }));
    }
  }, [editRow]);

  const handleDiscardRow = useCallback((r: LedgerRow) => {
    setD((current) => {
      if (!current[r.accountId]) return current;
      const next = { ...current };
      delete next[r.accountId];
      return next;
    });
    setMsg(`Discarded unsaved edits for ${r.name}`);
  }, []);

  const handleToggleMarkChange = useCallback((r: LedgerRow) => {
    editRow(r, (s) => ({ ...s, mark: !s.mark }));
  }, [editRow]);

  const handleUpdateBaldeOrder = useCallback((r: LedgerRow, raw: string) => {
    const { baldeProduct: bp, d: drafts } = latestRef.current;
    if (!bp) return;
    const draft = drafts[r.accountId];
    const next = parseBaldeOrderInput(raw);
    const canApply = isValidBaldeInitialOrder(next, getBaldeAdjustment(r, draft, bp));
    editRow(r, (state) => ({
      ...state,
      baldeOrderInput: raw,
      ...(canApply ? { vals: { ...state.vals, [bp.id]: next } } : {}),
    }));
  }, [editRow]);

  const handleStepBalde = useCallback((r: LedgerRow, delta: number) => {
    const { baldeProduct: bp, d: drafts } = latestRef.current;
    const draft = drafts[r.accountId];
    if (!bp || isBaldeOrderInvalid(r, draft, bp)) {
      setMsg(baldeOrderInputError);
      return;
    }
    try {
      const { draftAdjustment } = stepBaldeAdjustment(
        {
          initialOrder: getProductVal(r, draft, bp),
          savedAdjustment: r.items[bp.id]?.adjustment ?? 0,
          draftAdjustment: draft?.baldeAdjustment ?? 0,
        },
        delta,
      );
      editRow(r, (state) => ({ ...state, baldeAdjustment: draftAdjustment }));
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Could not update the Balde distribution adjustment.');
    }
  }, [editRow]);

  const moveCustomer = useCallback((customerId: string, targetId?: string, after = false) => {
    if (!targetId) return;
    const { orderedRows: currentOrdered, customOrder: currentCustom } = latestRef.current;
    const nextOrder = moveCustomerInOrder(currentOrdered.map((row) => row.customerId), customerId, targetId, after);
    if (!nextOrder) return;
    const activeIds = new Set(nextOrder);
    setCustomOrder([...nextOrder, ...currentCustom.filter((id) => !activeIds.has(id))]);
  }, []);

  const handleMoveStep = useCallback((customerId: string, direction: -1 | 1) => {
    const { visibleRows: currentVisible } = latestRef.current;
    const index = currentVisible.findIndex((row) => row.customerId === customerId);
    if (index < 0) return;
    const neighbor = currentVisible[index + direction];
    if (!neighbor) return;
    moveCustomer(customerId, neighbor.customerId, direction > 0);
  }, [moveCustomer]);

  const handleDragStartCustomer = useCallback((event: DragEvent<HTMLButtonElement>, customerId: string) => {
    if (!latestRef.current.editingOrder) return;
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', customerId);
    setDraggingCustomer(customerId);
  }, []);

  const handleDragEndCustomer = useCallback(() => {
    setDraggingCustomer(null);
  }, []);

  const handleDropCustomer = useCallback((event: DragEvent<HTMLElement>, targetId: string) => {
    event.preventDefault();
    const { editingOrder: isEditing, draggingCustomer: dragging } = latestRef.current;
    if (!isEditing) return;
    const sourceId = event.dataTransfer.getData('text/plain') || dragging;
    if (sourceId) moveCustomer(sourceId, targetId);
    setDraggingCustomer(null);
  }, [moveCustomer]);

  // Excel-like vertical & horizontal keyboard navigation across Table cells
  const handleTableKeyDown = useCallback((event: ReactKeyboardEvent<HTMLTableElement>) => {
    const target = event.target;
    if (!(target instanceof HTMLInputElement)) return;
    const colKey = target.dataset.colKey;
    if (!colKey) return;

    if (event.key === 'Enter' || event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      const moveDown = event.key === 'ArrowDown' || (event.key === 'Enter' && !event.shiftKey);
      const rowEl = target.closest('tr');
      if (!rowEl) return;
      const sibling = moveDown ? rowEl.nextElementSibling : rowEl.previousElementSibling;
      const nextInput = sibling?.querySelector<HTMLInputElement>(
        `input[data-col-key="${CSS.escape(colKey)}"]:not(:disabled)`,
      );
      if (nextInput) {
        event.preventDefault();
        nextInput.focus();
        nextInput.select();
        nextInput.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        // Prevent accidental value stepping when already at the top/bottom row
        event.preventDefault();
      }
      return;
    }

    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && (event.altKey || target.value === '')) {
      const rowEl = target.closest('tr');
      if (!rowEl) return;
      const rowInputs = [...rowEl.querySelectorAll<HTMLInputElement>('input[data-col-key]:not(:disabled)')];
      const currentIdx = rowInputs.indexOf(target);
      if (currentIdx < 0) return;
      const nextInput = rowInputs[currentIdx + (event.key === 'ArrowRight' ? 1 : -1)];
      if (nextInput) {
        event.preventDefault();
        nextInput.focus();
        nextInput.select();
        nextInput.scrollIntoView({ block: 'nearest', inline: 'nearest' });
      }
    }
  }, []);

  const handleSaveRow = useCallback((r: LedgerRow) => {
    const { d: drafts, baldeProduct: bp, isHistorical: hist, periodId: pid } = latestRef.current;
    const x = drafts[r.accountId];
    if (!x) return;
    if (isBaldeOrderInvalid(r, x, bp)) {
      setMsg(baldeOrderInputError);
      return;
    }
    setMsg(`Saving ${r.name}…`);
    setSavedAccountId(null);
    setBusyAction({ kind: 'row', accountId: r.accountId });
    start(async () => {
      try {
        const res = hist
          ? pid
            ? await postLedgerSave({
              mode: 'historical',
              periodId: pid,
              entries: [{
                accountId: r.accountId,
                values: {
                  ...x.vals,
                  ...(x.baldeAdjustment && bp ? { [bp.id]: getProductVal(r, x, bp) } : {}),
                },
                ...(x.baldeAdjustment ? { baldeAdjustment: x.baldeAdjustment } : {}),
                markChange: getMarkedChange(r, x, true),
                ...(x.opening !== undefined ? { openingBalance: x.opening } : {}),
                ...(paymentTotalDraft(r, x) !== undefined ? { paymentTotal: paymentTotalDraft(r, x) } : {}),
              }],
            })
            : { error: 'The historical period is missing. Reload the page before saving.' }
          : await postLedgerSave({
            mode: 'current',
            entries: [{
              accountId: r.accountId,
              values: {
                ...x.vals,
                ...(x.baldeAdjustment && bp ? { [bp.id]: getProductVal(r, x, bp) } : {}),
              },
              ...(x.baldeAdjustment ? { baldeAdjustment: x.baldeAdjustment } : {}),
              payment: x.payment,
              markChange: x.mark,
              ...(x.opening !== undefined ? { openingBalance: x.opening } : {}),
            }],
          });
        if (res.error) return setMsg(res.error);
        setMsg(`Saved ${r.name} at ${new Date().toLocaleTimeString()}`);
        setD((s) => { const n = { ...s }; delete n[r.accountId]; return n; });
        setSavedAccountId(r.accountId);
        router.refresh();
      } catch (error) {
        setMsg(error instanceof Error ? error.message : 'Could not save ledger entry');
      } finally {
        setBusyAction(null);
      }
    });
  }, [router]);

  const saveAll = (onSaved?: () => void) => {
    const failSave = (message: string) => {
      setMsg(message);
      if (onSaved) setNavigationError(message);
    };
    const entries = Object.entries(d);
    const invalidBaldeRow = rows.find((row) => isBaldeOrderInvalid(row, d[row.accountId], baldeProduct));
    if (invalidBaldeRow) {
      failSave(`${invalidBaldeRow.name}: ${baldeOrderInputError}`);
      return;
    }
    const rowByAccount = new Map(rows.map((row) => [row.accountId, row]));
    const accountIds = new Set(rowByAccount.keys());
    if (entries.some(([accountId]) => !accountIds.has(accountId))) {
      failSave('A customer entry is no longer in this period. Reload the ledger before saving.');
      return;
    }
    if (isHistorical && !periodId) {
      failSave('The historical period is missing. Reload the page before saving.');
      return;
    }
    const historicalPeriodId = periodId;
    setMsg(`Saving ${entries.length} entries…`);
    setSavedAccountId(null);
    setBusyAction({ kind: 'all' });
    start(async () => {
      try {
        const historicalEntries = entries.map(([accountId, draft]) => {
          const row = rowByAccount.get(accountId)!;
          return {
            accountId,
            values: {
              ...draft.vals,
              ...(draft.baldeAdjustment && baldeProduct
                ? { [baldeProduct.id]: getProductVal(row, draft, baldeProduct) }
                : {}),
            },
            ...(draft.baldeAdjustment ? { baldeAdjustment: draft.baldeAdjustment } : {}),
            markChange: draft.mark,
            ...(draft.opening !== undefined ? { openingBalance: draft.opening } : {}),
            ...(paymentTotalDraft(row, draft) !== undefined
              ? { paymentTotal: paymentTotalDraft(row, draft) }
              : {}),
          };
        });
        const currentEntries = entries.map(([accountId, draft]) => {
          const row = rowByAccount.get(accountId)!;
          return {
            accountId,
            values: {
              ...draft.vals,
              ...(draft.baldeAdjustment && baldeProduct
                ? { [baldeProduct.id]: getProductVal(row, draft, baldeProduct) }
                : {}),
            },
            ...(draft.baldeAdjustment ? { baldeAdjustment: draft.baldeAdjustment } : {}),
            payment: draft.payment,
            markChange: draft.mark,
            ...(draft.opening !== undefined ? { openingBalance: draft.opening } : {}),
          };
        });
        const result = isHistorical && historicalPeriodId
          ? await postLedgerSave({ mode: 'historical', periodId: historicalPeriodId, entries: historicalEntries })
          : await postLedgerSave({ mode: 'current', entries: currentEntries });
        if (result.error) return failSave(result.error);
        setD((current) => {
          const next = { ...current };
          entries.forEach(([accountId]) => delete next[accountId]);
          return next;
        });
        setMsg(`Saved ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`);
        if (onSaved) onSaved();
        else router.refresh();
      } catch (error) {
        failSave(error instanceof Error ? error.message : 'Could not save ledger entries');
      } finally {
        setBusyAction(null);
      }
    });
  };

  // Support Ctrl/Cmd+S to commit unsaved ledger edits directly
  const saveAllRef = useRef(saveAll);
  saveAllRef.current = saveAll;
  useEffect(() => {
    if (!dirty) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (!pending) saveAllRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [dirty, pending]);

  const openClearDialog = () => {
    setClearPreset('leave_balances');
    setClearFieldChoices({ orders: false, balance: false, payment: false, change: false });
    setClearAudience('all');
    setClearCustomerSelection(new Set());
    setClearCustomerSearch('');
    setClearError('');
    setClearStep('fields');
  };
  const closeClearDialog = () => {
    setClearStep(null);
    setClearError('');
    window.requestAnimationFrame(() => clearFieldsButtonRef.current?.focus());
  };
  const toggleClearCustomer = (accountId: string) => setClearCustomerSelection((current) => {
    const next = new Set(current);
    if (next.has(accountId)) next.delete(accountId);
    else next.add(accountId);
    return next;
  });
  const allVisibleClearCustomersSelected = visibleClearCustomers.length > 0
    && visibleClearCustomers.every((row) => clearCustomerSelection.has(row.accountId));
  const toggleVisibleClearCustomers = () => setClearCustomerSelection((current) => {
    const next = new Set(current);
    if (allVisibleClearCustomersSelected) visibleClearCustomers.forEach((row) => next.delete(row.accountId));
    else visibleClearCustomers.forEach((row) => next.add(row.accountId));
    return next;
  });
  const continueClearWorkflow = () => {
    if (clearPreset === 'custom' && !Object.values(clearFieldChoices).some(Boolean)) {
      setClearError('Choose at least one field to clear.');
      return;
    }
    setClearError('');
    setClearStep('customers');
  };
  const applyFieldClear = () => {
    const fields: ClearFieldChoices = clearPreset === 'all'
      ? { orders: true, balance: true, payment: true, change: true }
      : clearPreset === 'leave_balances'
        ? { orders: true, balance: false, payment: false, change: false }
        : clearFieldChoices;
    const fieldNames = [
      fields.orders && 'product orders and Balde adjustments',
      fields.balance && 'previous balances',
      fields.payment && 'payment inputs',
      fields.change && 'change markers',
    ].filter((value): value is string => Boolean(value));
    const targetRows = clearAudience === 'all'
      ? rows
      : rows.filter((row) => clearCustomerSelection.has(row.accountId));
    if (targetRows.length === 0) {
      setClearError('Select at least one customer.');
      return;
    }
    const targetLabel = clearAudience === 'all' ? 'all customers' : `${targetRows.length} selected customer${targetRows.length === 1 ? '' : 's'}`;
    if (!window.confirm(
      `Clear ${fieldNames.join(', ')} for ${targetLabel}? This changes the current inputs only. Save the ledger to apply the changes.`,
    )) return;

    setD((current) => {
      const next = { ...current };
      for (const row of targetRows) {
        const draft = current[row.accountId] ?? {
          vals: {}, payment: 0, mark: isHistorical ? row.markedChange ?? false : false,
        };
        const cleared: D = { ...draft };
        if (fields.orders) {
          cleared.vals = Object.fromEntries(
            products
              .filter((product) => product.active !== false || row.items[product.id] !== undefined)
              .map((product) => [product.id, 0]),
          );
          if (baldeProduct) {
            const savedAdj = row.items[baldeProduct.id]?.adjustment ?? 0;
            cleared.baldeAdjustment = savedAdj === 0 ? 0 : -savedAdj;
            cleared.baldeOrderInput = '';
          }
          cleared.charge = calculateRowCharges(row, products, cleared);
          cleared.chargeBaseRow = row;
          cleared.chargeBaseProducts = products;
        }
        if (fields.balance) cleared.opening = 0;
        if (fields.payment) {
          if (isHistorical) cleared.paymentTotal = 0;
          else cleared.payment = 0;
        }
        if (fields.change) cleared.mark = false;
        next[row.accountId] = cleared;
      }
      return next;
    });
    setSavedAccountId(null);
    setClearCustomerSelection(new Set());
    setClearStep(null);
    setClearError('');
    setMsg(`Cleared ${fieldNames.join(', ')} for ${targetLabel}. Save the row or all changes to apply.`);
    window.requestAnimationFrame(() => clearFieldsButtonRef.current?.focus());
  };

  const resumePendingNavigation = () => {
    const form = pendingFormRef.current;
    const submitter = pendingSubmitterRef.current;
    pendingFormRef.current = null;
    pendingSubmitterRef.current = null;
    setNavigationGuardOpen(false);
    setNavigationError('');
    allowLeaveRef.current = true;
    window.setTimeout(() => { allowLeaveRef.current = false; }, 3000);
    if (form) {
      allowFormSubmitRef.current = true;
      if (submitter instanceof HTMLButtonElement || submitter instanceof HTMLInputElement) form.requestSubmit(submitter);
      else form.requestSubmit();
      return;
    }
    const destination = pendingNavigation;
    setPendingNavigation(null);
    if (destination) router.push(destination);
  };
  const stayOnLedger = () => {
    pendingFormRef.current = null;
    pendingSubmitterRef.current = null;
    setPendingNavigation(null);
    setNavigationError('');
    setNavigationGuardOpen(false);
  };
  const saveAndContinue = () => {
    if (pending) return;
    setNavigationError('');
    saveAll(resumePendingNavigation);
  };

  const exportCsv = () => {
    const baldeId = baldeProduct?.id;
    const headers = [
      'Customer',
      ...products.map((product) => `${labels[product.code] ?? product.name}${product.code === 'balde' ? ' initial order (N)' : product.pricing_mode === 'manual_amount' ? ' amount (PHP)' : ' quantity'}`),
      ...(baldeProduct ? ['Balde adjustment (n)'] : []),
      'Previous balance (PHP)',
      'Current sales (PHP)',
      'Overall balance (PHP)',
      'Payment entry (PHP)',
      'Saved payments (PHP)',
      'Total paid applied (PHP)',
      'Change marked',
      'New balance (PHP)',
    ];
    const exportRows = rows.map((row) => {
      const draft = d[row.accountId];
      const charges = rowCharges.get(row.accountId) ?? 0;
      const previousBalance = getOpeningBalance(row, draft);
      const paid = getAppliedPayment(row, draft, isHistorical);
      const markedChange = getMarkedChange(row, draft, isHistorical);
      const account = computeAccount({ previousBalance, charges, payment: paid, markedAsChange: markedChange });
      const paymentEntry = isHistorical ? paid : draft?.payment ?? 0;
      return [
        row.name,
        ...products.map((product) => getProductVal(row, draft, product)),
        ...(baldeId ? [getBaldeAdjustment(row, draft, baldeProduct)] : []),
        previousBalance,
        charges,
        account.overallBalance,
        paymentEntry,
        row.paid,
        paid,
        markedChange ? 'Yes' : 'No',
        account.newBalance,
      ];
    });
    const csv = toCsv([headers, ...exportRows]);
    const blobUrl = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }));
    const anchor = document.createElement('a');
    const filenameDate = new Date().toISOString().slice(0, 10);
    anchor.href = blobUrl;
    anchor.download = `soya-${isHistorical ? 'historical-' : ''}${safeFilePart(periodLabel)}-${filenameDate}.csv`;
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(blobUrl), 1000);
  };

  const totalSales = ledgerTotals.sales;
  const totalPayments = ledgerTotals.payments;
  const totalPrevious = ledgerTotals.previous;
  const baldeDistribution = ledgerTotals.baldeDistribution;
  const totalBalde = baldeDistribution.initialTotal;
  const totalOutstanding = ledgerTotals.outstanding;
  const baldeVarianceNote = baldeDistribution.netAdjustment > 0
    ? `Surplus +${quantity(baldeDistribution.surplus)}`
    : baldeDistribution.netAdjustment < 0
      ? `Shortage ${quantity(baldeDistribution.shortage)}`
      : baldeDistribution.hasAdjustments
        ? 'Transfers balance; no net surplus or shortage'
        : 'No surplus or shortage recorded';
  const showOrderControls = sortMode === 'custom' && editingOrder;

  return (
    <div className={`ledger-page ledger-reference${density === 'compact' ? ' is-compact' : ''}${dirty ? ' has-unsaved-changes' : ''}`}>
      {dirty && <div className="ledger-unsaved-bar" role="region" aria-label="Unsaved ledger changes">
        <span aria-live="polite">Unsaved changes · {dirtyCount} {dirtyCount === 1 ? 'customer' : 'customers'} <small className="ledger-shortcut-hint">(Ctrl+S)</small></span>
        <div className="ledger-unsaved-bar-actions">
          <button type="button" className="btn sec" disabled={pending} onClick={() => {
            if (window.confirm(`Discard all unsaved edits for ${dirtyCount} ${dirtyCount === 1 ? 'customer' : 'customers'}?`)) {
              setD({});
              setMsg('Discarded all unsaved edits');
            }
          }}>Discard all</button>
          <button type="button" className="btn" disabled={pending} aria-busy={busyAction?.kind === 'all' || undefined} onClick={() => saveAll()}>
            {busyAction?.kind === 'all' ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>}
      <section className="ledger-stats" aria-label="Period summary">
        <div><span>Entries</span><strong>{rows.length}</strong></div>
        <div><span>Current sales</span><strong>{money(totalSales)}</strong></div>
        <div><span>Payments</span><strong>{money(totalPayments)}</strong></div>
        <div><span>Outstanding</span><strong>{money(totalOutstanding)}</strong></div>
        <div><span>Prev. balance</span><strong>{money(totalPrevious)}</strong></div>
        <div><span>Grand total</span><strong>{money(totalPrevious + totalSales)}</strong></div>
      </section>
      <div className="ledger-toolbar">
        <div className="ledger-filter-controls">
          <label className="search-field">
            <span className="sr-only">Filter customers by name</span>
            <input className="inp" type="search" placeholder="Filter by customer name…" value={query} onChange={(e) => setQuery(e.target.value)} />
          </label>
          <div className="ledger-view-toggle ledger-quick-filters" role="group" aria-label="Quick customer filters">
            <button type="button" className={`btn sec${quickFilter === 'all' ? ' is-selected' : ''}`} aria-pressed={quickFilter === 'all'} onClick={() => setQuickFilter('all')}>
              All ({rows.length})
            </button>
            <button type="button" className={`btn sec${quickFilter === 'due' ? ' is-selected' : ''}`} aria-pressed={quickFilter === 'due'} onClick={() => setQuickFilter('due')}>
              Balance due ({ledgerTotals.dueAccounts.size})
            </button>
            <button type="button" className={`btn sec${quickFilter === 'ordered' ? ' is-selected' : ''}`} aria-pressed={quickFilter === 'ordered'} onClick={() => setQuickFilter('ordered')}>
              Ordered ({ledgerTotals.orderedAccounts.size})
            </button>
            {dirtyCount > 0 && (
              <button type="button" className={`btn sec${quickFilter === 'dirty' ? ' is-selected' : ''}`} aria-pressed={quickFilter === 'dirty'} onClick={() => setQuickFilter('dirty')}>
                Unsaved ({dirtyCount})
              </button>
            )}
          </div>
          <label className="ledger-sort-control">
            <span>Order</span>
            <select className="inp" value={sortMode} onChange={(event) => {
              const next = event.target.value;
              setSortMode(next === 'custom' || next === 'balance_high' || next === 'balance_low' ? next : 'name');
              setEditingOrder(false);
              setDraggingCustomer(null);
            }}>
              <option value="name">Name A–Z</option>
              <option value="balance_high">New balance: highest first</option>
              <option value="balance_low">New balance: lowest first</option>
              <option value="custom">Custom (drag to arrange)</option>
            </select>
          </label>
          {view === 'table' && <label className="ledger-density-control">
            <span>Density</span>
            <select className="inp" aria-label="Table row density" value={density}
              onChange={(event) => setDensity(event.target.value === 'compact' ? 'compact' : 'comfortable')}>
              <option value="comfortable">Comfortable</option>
              <option value="compact">Compact</option>
            </select>
          </label>}
          {sortMode === 'custom' && <button
            type="button"
            className={`btn sec ledger-order-edit-toggle${editingOrder ? ' is-selected' : ''}`}
            aria-pressed={editingOrder}
            onClick={() => {
              setEditingOrder((current) => !current);
              setDraggingCustomer(null);
            }}
          >
            <svg viewBox="0 0 16 16" aria-hidden="true">
              {editingOrder
                ? <path d="m3 8 3.2 3.2L13 4.5" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" />
                : <path d="m10.9 2.2 2.9 2.9-8.6 8.6-3.5.7.7-3.5 8.5-8.7Zm-1 1 2.9 2.9" fill="none" stroke="currentColor" strokeWidth="1.2" strokeLinejoin="round" />}
            </svg>
            {editingOrder ? 'Done' : 'Edit order'}
          </button>}
          <div className="ledger-view-toggle" role="group" aria-label="Ledger layout">
            <button type="button" className={`btn sec${view === 'cards' ? ' is-selected' : ''}`} aria-pressed={view === 'cards'} onClick={() => setView('cards')}>Cards</button>
            <button type="button" className={`btn sec${view === 'table' ? ' is-selected' : ''}`} aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</button>
          </div>
        </div>
        <div className="ledger-save-actions">
          <p className={`save-status${dirty ? ' is-dirty' : ''}`} role="status">
            {dirty ? '● Unsaved changes' : '✓ All changes saved'} {msg && <span>{msg}</span>}
          </p>
          <button ref={clearFieldsButtonRef} type="button" className="btn sec ledger-clear-fields-open" onClick={openClearDialog}>Clear Fields</button>
          <button type="button" className="btn sec ledger-export-button" onClick={exportCsv} title="Export all customers, including unsaved entries">
            Export CSV
          </button>
        </div>
      </div>
      {visibleRows.length === 0 ? (
        <div className="card empty-state">
          <p style={{ margin: '0 0 10px' }}>No customers match the active search or filter.</p>
          {(query || quickFilter !== 'all') && (
            <button type="button" className="btn sec" onClick={() => { setQuery(''); setQuickFilter('all'); }}>
              Reset filters
            </button>
          )}
        </div>
      ) : view === 'cards' ? (
        <div className="ledger-customer-list">
          {visibleRows.map((r, index) => (
            <LedgerCustomerCard
              key={r.accountId}
              row={r}
              draft={d[r.accountId]}
              charges={rowCharges.get(r.accountId) ?? 0}
              baldeProduct={baldeProduct}
              otherProducts={otherProducts}
              isHistorical={isHistorical}
              pending={pending}
              isSaving={busyAction?.kind === 'row' && busyAction.accountId === r.accountId}
              isSaved={savedAccountId === r.accountId}
              isDragging={draggingCustomer === r.customerId}
              editingOrder={editingOrder}
              showOrderControls={showOrderControls}
              canMoveUp={showOrderControls && index > 0}
              canMoveDown={showOrderControls && index < visibleRows.length - 1}
              onUpdateProduct={handleUpdateProduct}
              onUpdateOpening={handleUpdateOpening}
              onUpdatePayment={handleUpdatePayment}
              onPayFull={handlePayFull}
              onToggleMarkChange={handleToggleMarkChange}
              onUpdateBaldeOrder={handleUpdateBaldeOrder}
              onStepBalde={handleStepBalde}
              onSaveRow={handleSaveRow}
              onDiscardRow={handleDiscardRow}
              onDragStartCustomer={handleDragStartCustomer}
              onDragEndCustomer={handleDragEndCustomer}
              onDropCustomer={handleDropCustomer}
              onMoveStep={handleMoveStep}
            />
          ))}
        </div>
      ) : (
        <>
        <div ref={stickyHeaderRef} className="ledger-sticky-header" aria-hidden="true">
          <div className="ledger-sticky-header-inner" />
        </div>
        <div ref={tableScrollRef} className="ledger-table-scroll">
          <table className="ledger-grid-table" onKeyDown={handleTableKeyDown}>
            <thead><tr>
              <th><span className="ledger-column-label customer-column-label">Customer</span></th>
              {products.map((product) => <th key={product.id}><span className="ledger-column-label">{labels[product.code] ?? product.name}</span></th>)}
              <th className="ledger-table-number-heading"><span className="ledger-column-label">Current sales</span></th>
              <th className="ledger-table-number-heading"><span className="ledger-column-label">Previous balance</span></th>
              <th className="ledger-table-number-heading"><span className="ledger-column-label">Overall balance</span></th>
              <th className="ledger-table-number-heading"><span className="ledger-column-label">{isHistorical ? 'Day payment total' : 'Payment'}</span></th>
              <th className="ledger-table-number-heading"><span className="ledger-column-label">Change</span></th>
              <th className="ledger-table-number-heading" aria-sort={sortMode === 'balance_high' ? 'descending' : sortMode === 'balance_low' ? 'ascending' : 'none'}>
                <button type="button" className="ledger-sort-heading" data-sort-balance
                  aria-label={sortMode === 'balance_high' ? 'Sort new balance lowest first' : 'Sort new balance highest first'}
                  title={sortMode === 'balance_low' ? 'New balance, lowest first' : 'New balance, highest first'}
                  onClick={() => {
                    setSortMode((current) => current === 'balance_high' ? 'balance_low' : 'balance_high');
                    setEditingOrder(false);
                  }}>
                  <span className="ledger-column-label">New balance</span>
                  <span className="ledger-sort-indicator" aria-hidden="true">
                    {sortMode === 'balance_high' ? '↓' : sortMode === 'balance_low' ? '↑' : '↕'}
                  </span>
                </button>
              </th>
              <th><span className="sr-only">Actions</span></th>
            </tr></thead>
            <tbody>{visibleRows.map((r, index) => (
              <LedgerCustomerTableRow
                key={r.accountId}
                row={r}
                draft={d[r.accountId]}
                charges={rowCharges.get(r.accountId) ?? 0}
                products={products}
                baldeProduct={baldeProduct}
                isHistorical={isHistorical}
                pending={pending}
                isSaving={busyAction?.kind === 'row' && busyAction.accountId === r.accountId}
                isSaved={savedAccountId === r.accountId}
                isDragging={draggingCustomer === r.customerId}
                editingOrder={editingOrder}
                showOrderControls={showOrderControls}
                canMoveUp={showOrderControls && index > 0}
                canMoveDown={showOrderControls && index < visibleRows.length - 1}
                onUpdateProduct={handleUpdateProduct}
                onUpdateOpening={handleUpdateOpening}
                onUpdatePayment={handleUpdatePayment}
                onPayFull={handlePayFull}
                onToggleMarkChange={handleToggleMarkChange}
                onUpdateBaldeOrder={handleUpdateBaldeOrder}
                onStepBalde={handleStepBalde}
                onSaveRow={handleSaveRow}
                onDiscardRow={handleDiscardRow}
                onDragStartCustomer={handleDragStartCustomer}
                onDragEndCustomer={handleDragEndCustomer}
                onDropCustomer={handleDropCustomer}
                onMoveStep={handleMoveStep}
              />
            ))}</tbody>
          </table>
        </div>
        {hasHorizontalOverflow && <div className="ledger-scrollbar-bottom-space" aria-hidden="true" />}
        {hasHorizontalOverflow && <div
          ref={bottomScrollRef}
          className="ledger-bottom-scroll"
          role="region"
          aria-label="Scroll ledger columns horizontally"
          tabIndex={0}
        >
          <div ref={bottomScrollContentRef} className="ledger-bottom-scroll-content" />
        </div>}
        </>
      )}
      {showFormula && <section className="soya-formula-card">
        <div className="soya-formula">
          <span>Total Balde (initial orders, N): <strong>{quantity(totalBalde)}</strong></span>
        </div>
        <p className="soya-formula-note">
          Net distribution variance: {baldeVarianceNote}
        </p>
      </section>}
      {clearStep && <div className="ledger-clear-overlay">
        <section className="ledger-clear-dialog" role="dialog" aria-modal="true" aria-labelledby="ledger-clear-title"
          onKeyDown={(event) => {
            if (event.key === 'Escape') { closeClearDialog(); return; }
            if (event.key === 'Tab') {
              const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>(
                'button:not(:disabled), input[type="checkbox"]:not(:disabled), input[type="radio"]:checked:not(:disabled), input[type="search"]:not(:disabled)',
              )];
              if (focusable.length === 0) return;
              const first = focusable[0];
              const last = focusable[focusable.length - 1];
              if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
              else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
            }
          }}>
          <header className="ledger-clear-dialog-heading">
            <div><p className="eyebrow">STEP {clearStep === 'fields' ? '1' : '2'} OF 2</p><h2 id="ledger-clear-title">{clearStep === 'fields' ? 'Choose fields to clear' : 'Choose customers'}</h2></div>
            <button type="button" className="btn sec" onClick={closeClearDialog}>Cancel</button>
          </header>
          {clearStep === 'fields' ? <>
            <fieldset className="ledger-clear-options">
              <legend>What should be cleared?</legend>
              <label><input type="radio" name="clear-preset" value="all" autoFocus={clearPreset === 'all'} checked={clearPreset === 'all'} onChange={() => setClearPreset('all')} />
                <span><strong>All</strong><small>Orders, previous balances, payment inputs, and change markers.</small></span>
              </label>
              <label><input type="radio" name="clear-preset" value="leave_balances" autoFocus={clearPreset === 'leave_balances'} checked={clearPreset === 'leave_balances'} onChange={() => setClearPreset('leave_balances')} />
                <span><strong>Leave Balances</strong><small>Clear product orders only. Keep previous balances and payment inputs.</small></span>
              </label>
              <label><input type="radio" name="clear-preset" value="custom" autoFocus={clearPreset === 'custom'} checked={clearPreset === 'custom'} onChange={() => setClearPreset('custom')} />
                <span><strong>Select fields to clear</strong><small>Choose only the inputs you want reset.</small></span>
              </label>
            </fieldset>
            {clearPreset === 'custom' && <fieldset className="ledger-clear-custom-fields">
              <legend>Fields</legend>
              {([
                ['orders', 'Product orders', 'All product quantities and Balde adjustments.'],
                ['balance', 'Previous balance', 'The editable previous balance input.'],
                ['payment', isHistorical ? 'Day payment total' : 'Payment input', 'The editable payment input only.'],
                ['change', 'Change marker', 'Clear the pending change marker.'],
              ] as const).map(([key, label, description]) => (
                <label key={key}>
                  <input type="checkbox" checked={clearFieldChoices[key]} onChange={(event) => {
                    setClearFieldChoices((current) => ({ ...current, [key]: event.target.checked }));
                    setClearError('');
                  }} />
                  <span><strong>{label}</strong><small>{description}</small></span>
                </label>
              ))}
            </fieldset>}
            {clearError && <p className="form-message" role="alert">{clearError}</p>}
            <footer className="ledger-clear-dialog-actions">
              <button type="button" className="btn sec" onClick={closeClearDialog}>Cancel</button>
              <button type="button" className="btn" onClick={continueClearWorkflow}>Choose customers</button>
            </footer>
          </> : <>
            <fieldset className="ledger-clear-options ledger-clear-audience">
              <legend>Who should have these fields cleared?</legend>
              <label><input type="radio" name="clear-audience" value="all" autoFocus={clearAudience === 'all'} checked={clearAudience === 'all'} onChange={() => setClearAudience('all')} />
                <span><strong>All customers</strong><small>Clear the selected fields for everyone in this period.</small></span>
              </label>
              <label><input type="radio" name="clear-audience" value="selected" autoFocus={clearAudience === 'selected'} checked={clearAudience === 'selected'} onChange={() => setClearAudience('selected')} />
                <span><strong>Selection of Customer</strong><small>Choose specific customers below.</small></span>
              </label>
            </fieldset>
            {clearAudience === 'selected' && <div className="ledger-clear-selection">
              <div className="ledger-clear-selection-tools">
                <input className="inp" type="search" aria-label="Search customers to clear" placeholder="Find a customer…"
                  value={clearCustomerSearch} onChange={(event) => setClearCustomerSearch(event.target.value)} />
                <button type="button" className="btn sec" disabled={visibleClearCustomers.length === 0} onClick={toggleVisibleClearCustomers}>
                  {allVisibleClearCustomersSelected ? 'Deselect shown' : 'Select shown'}
                </button>
                <span>{clearCustomerSelection.size} selected</span>
              </div>
              <div className="ledger-clear-customer-list" role="group" aria-label="Customers to clear">
                {visibleClearCustomers.map((row) => <label key={row.accountId}>
                  <input type="checkbox" checked={clearCustomerSelection.has(row.accountId)} onChange={() => toggleClearCustomer(row.accountId)} />
                  <span>{row.name}</span>
                </label>)}
                {visibleClearCustomers.length === 0 && <p className="muted-copy">No customers match that search.</p>}
              </div>
            </div>}
            {clearError && <p className="form-message" role="alert">{clearError}</p>}
            <footer className="ledger-clear-dialog-actions">
              <button type="button" className="btn sec" onClick={() => { setClearError(''); setClearStep('fields'); }}>Back</button>
              <button type="button" className="btn sec" onClick={closeClearDialog}>Cancel</button>
              <button type="button" className="btn ledger-clear-confirm"
                disabled={pending || (clearAudience === 'selected' && clearCustomerSelection.size === 0)} onClick={applyFieldClear}>Clear Fields</button>
            </footer>
          </>}
        </section>
      </div>}
      {navigationGuardOpen && <div className="ledger-clear-overlay">
        <section className="ledger-clear-dialog ledger-navigation-dialog" role="alertdialog" aria-modal="true"
          aria-labelledby="ledger-navigation-title" aria-describedby="ledger-navigation-copy"
          onKeyDown={(event) => {
            if (event.key === 'Escape') { stayOnLedger(); return; }
            if (event.key === 'Tab') {
              const focusable = [...event.currentTarget.querySelectorAll<HTMLElement>('button:not(:disabled)')];
              if (focusable.length === 0) return;
              const first = focusable[0];
              const last = focusable[focusable.length - 1];
              if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last.focus(); }
              else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first.focus(); }
            }
          }}>
          <header className="ledger-clear-dialog-heading">
            <div><p className="eyebrow">UNSAVED LEDGER</p><h2 id="ledger-navigation-title">Save before leaving?</h2></div>
          </header>
          <p id="ledger-navigation-copy" className="ledger-navigation-copy">
            {pendingFormRef.current
              ? `You have unsaved changes for ${dirtyCount} ${dirtyCount === 1 ? 'customer' : 'customers'}. Choose whether to save them before signing out.`
              : `You have unsaved changes for ${dirtyCount} ${dirtyCount === 1 ? 'customer' : 'customers'}. Save them before continuing to another page, or continue without saving.`}
          </p>
          {navigationError && <p className="form-message" role="alert">Could not save changes: {navigationError}</p>}
          <footer className="ledger-clear-dialog-actions ledger-navigation-dialog-actions">
            <button type="button" className="btn sec" autoFocus onClick={stayOnLedger}>Stay here</button>
            <button type="button" className="btn sec ledger-navigation-discard" disabled={pending} onClick={resumePendingNavigation}>Continue without saving</button>
            <button type="button" className="btn" disabled={pending} onClick={saveAndContinue}>Save and continue</button>
          </footer>
        </section>
      </div>}
    </div>
  );
}
