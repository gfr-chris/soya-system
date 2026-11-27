'use client';
import { useEffect, useMemo, useState, useTransition, type DragEvent, type FormEvent } from 'react';
import { adjustBalde, computeAccount, lineAmount } from '@/lib/domain/ledger';
import { peso } from '@/lib/format';
import { saveFormula } from '@/features/admin/actions';
import { saveEntries, saveHistoricalEntries } from './actions';
import LoadingSpinner from '@/components/LoadingSpinner';
import type { LedgerRow } from './data';
import { moveCustomerInOrder, orderLedgerRows, type LedgerSortMode } from './order';

type P = { id: string; code: string; name: string; pricing_mode: 'unit_price' | 'manual_amount'; current_price: number | null };
type D = { vals: Record<string, number>; payment: number; paymentTotal?: number; mark: boolean; opening?: number };
type Formula = { multiplier: number; adder: number };
type LedgerView = 'cards' | 'table';
type BusyAction = { kind: 'row'; accountId: string } | { kind: 'all' } | { kind: 'formula' } | null;
const ledgerPreferencesKey = 'soya-ledger-preferences-v1';
const labels: Record<string, string> = {
  cup_3oz: '3oz', cup_5oz: '5oz', cup_6oz: '6oz', cup_7oz: '7oz', cup_8oz: '8oz',
  cup_10oz: '10oz', sago: 'Sago', sugar: 'Sugar', bottle: 'Bottle',
  bottle_soya: 'Bot. w/Soya', tabo: 'Tabo',
};

export default function LedgerGrid({ products, rows, formula, canEditFormula, mode = 'current', periodId, showFormula = true }: {
  products: P[];
  rows: LedgerRow[];
  formula: Formula;
  canEditFormula: boolean;
  mode?: 'current' | 'historical';
  periodId?: string;
  showFormula?: boolean;
}) {
  const [d, setD] = useState<Record<string, D>>({});
  const [msg, setMsg] = useState('');
  const [query, setQuery] = useState('');
  const [view, setView] = useState<LedgerView>('cards');
  const [sortMode, setSortMode] = useState<LedgerSortMode>('name');
  const [customOrder, setCustomOrder] = useState<string[]>([]);
  const [preferencesLoaded, setPreferencesLoaded] = useState(false);
  const [draggingCustomer, setDraggingCustomer] = useState<string | null>(null);
  const [busyAction, setBusyAction] = useState<BusyAction>(null);
  const [multiplierDraft, setMultiplierDraft] = useState(String(formula.multiplier));
  const [adderDraft, setAdderDraft] = useState(String(formula.adder));
  const [editingFormula, setEditingFormula] = useState(false);
  const [formulaMessage, setFormulaMessage] = useState('');
  const [pending, start] = useTransition();
  const isHistorical = mode === 'historical';
  const dirty = Object.keys(d).length > 0;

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
        if (value.sortMode === 'name' || value.sortMode === 'custom') setSortMode(value.sortMode);
        if (Array.isArray(value.customOrder) && value.customOrder.every((id) => typeof id === 'string')) {
          setCustomOrder(value.customOrder);
        }
      }
    } catch (error) {
      setMsg(error instanceof Error ? `Could not load saved ledger preferences: ${error.message}` : 'Could not load saved ledger preferences');
    } finally {
      setPreferencesLoaded(true);
    }
  }, []);

  useEffect(() => {
    if (!preferencesLoaded) return;
    try {
      window.localStorage.setItem(ledgerPreferencesKey, JSON.stringify({ view, sortMode, customOrder }));
    } catch (error) {
      setMsg(error instanceof Error ? `Could not save ledger preferences: ${error.message}` : 'Could not save ledger preferences');
    }
  }, [preferencesLoaded, view, sortMode, customOrder]);

  useEffect(() => {
    setMultiplierDraft(String(formula.multiplier));
    setAdderDraft(String(formula.adder));
  }, [formula.multiplier, formula.adder]);

  useEffect(() => { // warn before leaving with unsaved edits
    if (!dirty) return;
    const h = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', h);
    return () => window.removeEventListener('beforeunload', h);
  }, [dirty]);

  const edit = (r: LedgerRow, f: (x: D) => D) => setD((s) => ({ ...s, [r.accountId]: f(s[r.accountId] ?? {
    vals: {}, payment: 0, mark: isHistorical ? r.markedChange ?? false : false,
  }) }));
  const val = (r: LedgerRow, p: P) => d[r.accountId]?.vals[p.id] ?? r.items[p.id]?.value ?? 0;
  const paymentFor = (r: LedgerRow) => isHistorical
    ? d[r.accountId]?.paymentTotal ?? r.paid
    : r.paid + (d[r.accountId]?.payment ?? 0);
  const markedChangeFor = (r: LedgerRow) => isHistorical
    ? d[r.accountId]?.mark ?? r.markedChange ?? false
    : d[r.accountId]?.mark ?? false;
  const baldeProduct = products.find((p) => p.code === 'balde');
  const otherProducts = products.filter((p) => p.code !== 'balde');
  const rowCharges = useMemo(() => new Map(rows.map((r) => [r.accountId, Math.round(products.reduce((sum, p) => {
    const v = val(r, p);
    const price = r.items[p.id]?.price ?? Number(p.current_price);
    return sum + (p.pricing_mode === 'manual_amount' ? lineAmount({ mode: 'manual_amount', amount: v }) : lineAmount({ mode: 'unit_price', quantity: v, unitPrice: price ?? 0 }));
  }, 0) * 100) / 100])), [rows, products, d]);
  const orderedRows = useMemo(() => orderLedgerRows(rows, sortMode, customOrder), [rows, sortMode, customOrder]);
  const visibleRows = orderedRows.filter((r) => r.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()));
  const totalSales = rows.reduce((sum, r) => sum + (rowCharges.get(r.accountId) ?? 0), 0);
  const totalPayments = rows.reduce((sum, r) => sum + paymentFor(r), 0);
  const opening = (r: LedgerRow) => d[r.accountId]?.opening ?? r.opening;
  const paymentTotalDraft = (r: LedgerRow, draft: D) => {
    if (draft.paymentTotal !== undefined) return draft.paymentTotal;
    return draft.mark !== (r.markedChange ?? false) ? r.paid : undefined;
  };
  const moveCustomer = (customerId: string, targetId?: string, after = false) => {
    if (!targetId) return;
    const nextOrder = moveCustomerInOrder(orderedRows.map((row) => row.customerId), customerId, targetId, after);
    if (!nextOrder) return;
    const activeIds = new Set(nextOrder);
    setCustomOrder([...nextOrder, ...customOrder.filter((id) => !activeIds.has(id))]);
  };
  const handleDrop = (event: DragEvent<HTMLElement>, targetId: string) => {
    event.preventDefault();
    const sourceId = event.dataTransfer.getData('text/plain') || draggingCustomer;
    if (sourceId) moveCustomer(sourceId, targetId);
    setDraggingCustomer(null);
  };
  const handleDragStart = (event: DragEvent<HTMLButtonElement>, customerId: string) => {
    event.dataTransfer.effectAllowed = 'move';
    event.dataTransfer.setData('text/plain', customerId);
    setDraggingCustomer(customerId);
  };
  const isSavingRow = (accountId: string) => busyAction?.kind === 'row' && busyAction.accountId === accountId;
  const rowOrderControls = (row: LedgerRow, index: number) => sortMode === 'custom' ? (
    <span className="ledger-order-controls">
      <button type="button" className="ledger-drag-handle" draggable
        aria-label={`Drag to reorder ${row.name}`} title="Drag to reorder"
        onDragStart={(event) => handleDragStart(event, row.customerId)}
        onDragEnd={() => setDraggingCustomer(null)}>
        <svg viewBox="0 0 16 16" aria-hidden="true">
          <circle cx="5" cy="3" r="1" /><circle cx="11" cy="3" r="1" />
          <circle cx="5" cy="8" r="1" /><circle cx="11" cy="8" r="1" />
          <circle cx="5" cy="13" r="1" /><circle cx="11" cy="13" r="1" />
        </svg>
      </button>
      <button type="button" className="ledger-order-step" aria-label={`Move ${row.name} up`} disabled={index === 0}
        onClick={() => moveCustomer(row.customerId, visibleRows[index - 1]?.customerId, false)}>↑</button>
      <button type="button" className="ledger-order-step" aria-label={`Move ${row.name} down`} disabled={index === visibleRows.length - 1}
        onClick={() => moveCustomer(row.customerId, visibleRows[index + 1]?.customerId, true)}>↓</button>
    </span>
  ) : null;
  const totalPrevious = rows.reduce((sum, r) => sum + opening(r), 0);
  const totalBalde = baldeProduct ? rows.reduce((sum, r) => sum + val(r, baldeProduct), 0) : 0;
  const multiplierValue = Number(multiplierDraft);
  const adderValue = Number(adderDraft);
  const formulaPreviewValid = multiplierDraft.trim() !== '' && adderDraft.trim() !== ''
    && Number.isFinite(multiplierValue) && multiplierValue >= 0
    && Number.isFinite(adderValue) && adderValue >= 0;
  const formulaDirty = multiplierDraft !== String(formula.multiplier) || adderDraft !== String(formula.adder);
  const soyaBeans = formulaPreviewValid ? totalBalde * multiplierValue + adderValue : null;
  const totalOutstanding = rows.reduce((sum, r) => {
    return sum + computeAccount({
      previousBalance: opening(r),
      charges: rowCharges.get(r.accountId) ?? 0,
      payment: paymentFor(r),
      markedAsChange: markedChangeFor(r),
    }).newBalance;
  }, 0);
  const money = (amount: number) => peso(Math.round(amount * 100) / 100);
  const quantity = (amount: number) => amount.toLocaleString('en-PH', { maximumFractionDigits: 2 });
  const inputValue = (amount: number) => amount || '';
  const updateValue = (r: LedgerRow, p: P, raw: string) => {
    const next = raw === '' ? 0 : Number(raw);
    if (!Number.isFinite(next) || next < 0) return;
    edit(r, (s) => ({ ...s, vals: { ...s.vals, [p.id]: next } }));
  };
  const stepBalde = (r: LedgerRow, delta: number) => {
    if (!baldeProduct) return;
    try {
      updateValue(r, baldeProduct, String(adjustBalde(val(r, baldeProduct), delta)));
    } catch (error) {
      setMsg(error instanceof Error ? error.message : 'Invalid Balde adjustment');
    }
  };

  const submitFormula = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const formData = new FormData(event.currentTarget);
    setFormulaMessage('Saving formula…');
    setBusyAction({ kind: 'formula' });
    start(async () => {
      try {
        await saveFormula(formData);
        setEditingFormula(false);
        setFormulaMessage('Formula saved');
      } catch (error) {
        setFormulaMessage(error instanceof Error ? error.message : 'Could not save formula');
      } finally {
        setBusyAction(null);
      }
    });
  };

  const cancelFormulaEdit = () => {
    setMultiplierDraft(String(formula.multiplier));
    setAdderDraft(String(formula.adder));
    setFormulaMessage('');
    setEditingFormula(false);
  };

  const save = (r: LedgerRow) => {
    const x = d[r.accountId];
    if (!x) return;
    setMsg(`Saving ${r.name}…`);
    setBusyAction({ kind: 'row', accountId: r.accountId });
    start(async () => {
      try {
        const res = isHistorical
          ? periodId
            ? await saveHistoricalEntries(periodId, [{
              accountId: r.accountId,
              values: x.vals,
              markChange: markedChangeFor(r),
              ...(x.opening !== undefined ? { openingBalance: x.opening } : {}),
              ...(paymentTotalDraft(r, x) !== undefined ? { paymentTotal: paymentTotalDraft(r, x) } : {}),
            }])
            : { error: 'The historical period is missing. Reload the page before saving.' }
          : await saveEntries([{
            accountId: r.accountId,
            values: x.vals,
            payment: x.payment,
            markChange: x.mark,
            ...(x.opening !== undefined ? { openingBalance: x.opening } : {}),
          }]);
        if (res.error) return setMsg(res.error);
        setMsg(`Saved ${r.name} at ${new Date().toLocaleTimeString()}`);
        setD((s) => { const n = { ...s }; delete n[r.accountId]; return n; });
      } catch (error) {
        setMsg(error instanceof Error ? error.message : 'Could not save ledger entry');
      } finally {
        setBusyAction(null);
      }
    });
  };

  const saveAll = () => {
    const entries = Object.entries(d);
    const accountIds = new Set(rows.map((row) => row.accountId));
    if (entries.some(([accountId]) => !accountIds.has(accountId))) {
      setMsg('A customer entry is no longer in this period. Reload the ledger before saving.');
      return;
    }
    if (isHistorical && !periodId) {
      setMsg('The historical period is missing. Reload the page before saving.');
      return;
    }
    const historicalPeriodId = periodId;
    setMsg(`Saving ${entries.length} entries…`);
    setBusyAction({ kind: 'all' });
    start(async () => {
      try {
        const historicalEntries = entries.map(([accountId, draft]) => {
          const row = rows.find((item) => item.accountId === accountId);
          return {
            accountId,
            values: draft.vals,
            markChange: draft.mark,
            ...(draft.opening !== undefined ? { openingBalance: draft.opening } : {}),
            ...(row && paymentTotalDraft(row, draft) !== undefined
              ? { paymentTotal: paymentTotalDraft(row, draft) }
              : {}),
          };
        });
        const result = isHistorical && historicalPeriodId
          ? await saveHistoricalEntries(historicalPeriodId, historicalEntries)
          : await saveEntries(entries.map(([accountId, draft]) => ({
            accountId, values: draft.vals, payment: draft.payment, markChange: draft.mark,
            ...(draft.opening !== undefined ? { openingBalance: draft.opening } : {}),
          })));
        if (result.error) return setMsg(result.error);
        setD((current) => {
          const next = { ...current };
          entries.forEach(([accountId]) => delete next[accountId]);
          return next;
        });
        setMsg(`Saved ${entries.length} ${entries.length === 1 ? 'entry' : 'entries'}`);
      } catch (error) {
        setMsg(error instanceof Error ? error.message : 'Could not save ledger entries');
      } finally {
        setBusyAction(null);
      }
    });
  };

  return (
    <div className="ledger-page ledger-reference">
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
          <label className="ledger-sort-control">
            <span>Order</span>
            <select className="inp" value={sortMode} onChange={(event) => setSortMode(event.target.value === 'custom' ? 'custom' : 'name')}>
              <option value="name">Name A–Z</option>
              <option value="custom">Custom (drag to arrange)</option>
            </select>
          </label>
          <div className="ledger-view-toggle" role="group" aria-label="Ledger layout">
            <button type="button" className={`btn sec${view === 'cards' ? ' is-selected' : ''}`} aria-pressed={view === 'cards'} onClick={() => setView('cards')}>Cards</button>
            <button type="button" className={`btn sec${view === 'table' ? ' is-selected' : ''}`} aria-pressed={view === 'table'} onClick={() => setView('table')}>Table</button>
          </div>
        </div>
        <div className="ledger-save-actions">
          <p className={`save-status${dirty ? ' is-dirty' : ''}`} role="status">
            {dirty ? '● Unsaved changes' : '✓ All changes saved'} {msg && <span>{msg}</span>}
          </p>
          <button type="button" className="btn" disabled={!dirty || pending} aria-busy={busyAction?.kind === 'all' || undefined} onClick={saveAll}>
            {busyAction?.kind === 'all' && <LoadingSpinner />}{busyAction?.kind === 'all' ? 'Saving…' : 'Save changes'}
          </button>
        </div>
      </div>
      {visibleRows.length === 0 ? <p className="empty-state">No customers match this search.</p> : view === 'cards' ? (
        <div className="ledger-customer-list">
          {visibleRows.map((r, index) => {
            const x = d[r.accountId];
            const c = rowCharges.get(r.accountId) ?? 0;
            const previousBalance = opening(r);
            const a = computeAccount({ previousBalance, charges: c, payment: paymentFor(r), markedAsChange: markedChangeFor(r) });
            const paymentOverage = isHistorical
              ? a.potentialOverpayment
              : Math.max(a.potentialOverpayment - Math.max(r.paid - a.overallBalance, 0), 0);
            const balde = baldeProduct ? val(r, baldeProduct) : 0;
            const baldeUnitPrice = baldeProduct
              ? r.items[baldeProduct.id]?.price ?? baldeProduct.current_price
              : null;
            return (
              <article
                className={`ledger-customer-card${draggingCustomer === r.customerId ? ' is-dragging' : ''}`}
                key={r.accountId}
                onDragOver={(event) => event.preventDefault()}
                onDrop={(event) => handleDrop(event, r.customerId)}
              >
                <header className="ledger-customer-heading">
                  <div className="ledger-customer-title">{rowOrderControls(r, index)}<h2>{r.name}</h2></div>
                  <label className="ledger-opening-field">
                    <span>Previous balance</span>
                    <span className="ledger-money-input">
                      <span>₱</span>
                      <input className="inp" type="number" min={0} step={0.01} inputMode="decimal"
                        aria-label={`Previous balance for ${r.name}`} value={inputValue(previousBalance)} disabled={pending}
                        onChange={(e) => {
                          const next = e.target.value === '' ? 0 : Number(e.target.value);
                          if (!Number.isFinite(next) || next < 0) return;
                          edit(r, (s) => ({ ...s, opening: next }));
                        }} />
                    </span>
                  </label>
                </header>
                <div className="ledger-product-grid">
                  {baldeProduct && <div className="ledger-product-field">
                    <span>Balde <small>{money(baldeUnitPrice ?? 0)} / unit</small></span>
                    <span className="balde-input-wrap">
                      <input className="inp" type="number" min={0} step={0.25} inputMode="decimal"
                        aria-label={`Balde quantity for ${r.name}`} value={inputValue(balde)} disabled={pending}
                        onChange={(e) => updateValue(r, baldeProduct, e.target.value)} />
                      <span className="balde-step-buttons">
                        <button type="button" aria-label={`Subtract 0.25 Balde for ${r.name}`} disabled={pending || balde < 0.25} onClick={() => stepBalde(r, -0.25)}>−</button>
                        <button type="button" aria-label={`Add 0.25 Balde for ${r.name}`} disabled={pending} onClick={() => stepBalde(r, 0.25)}>+</button>
                      </span>
                    </span>
                  </div>}
                  {otherProducts.map((p) => (
                    <label className="ledger-product-field" key={p.id}>
                      <span>{labels[p.code] ?? p.name}{p.code === 'sago' && <small>peso amount</small>}</span>
                      <input className="inp" type="number" min={0} inputMode="decimal"
                        step={p.pricing_mode === 'manual_amount' ? 0.01 : 1}
                        aria-label={p.code === 'sago' ? `Sago amount in pesos for ${r.name}` : `${p.name} for ${r.name}`}
                        value={inputValue(val(r, p))} placeholder="0" disabled={pending}
                        onChange={(e) => updateValue(r, p, e.target.value)} />
                    </label>
                  ))}
                </div>
                <footer className="ledger-customer-summary">
                  <div><span>Current sales</span><strong className="current-total">{money(c)}</strong></div>
                  <div><span>Overall balance</span><strong>{money(a.overallBalance)}</strong></div>
                  <label className="ledger-payment-field"><span>{isHistorical ? 'Day payment total' : 'Payment'}</span>
                    <input className="inp" type="number" min={0} step={0.01} inputMode="decimal" placeholder="0"
                      aria-label={`Payment for ${r.name}`}
                      value={inputValue(isHistorical ? paymentFor(r) : x?.payment ?? 0)} disabled={pending}
                      onChange={(e) => {
                        const next = e.target.value === '' ? 0 : Number(e.target.value);
                        if (!Number.isFinite(next) || next < 0) return;
                        edit(r, (s) => isHistorical ? ({ ...s, paymentTotal: next }) : ({ ...s, payment: next }));
                      }} />
                  </label>
                  <div className="ledger-change-field"><span>Change</span>{paymentOverage > 0 && (isHistorical ? paymentFor(r) > 0 : (x?.payment ?? 0) > 0)
                    ? <button className={`btn${markedChangeFor(r) ? ' marked-change' : ' sec'}`} disabled={pending} onClick={() => edit(r, (s) => ({ ...s, mark: !s.mark }))}>
                        {markedChangeFor(r) ? `✓ ${money(paymentOverage)}` : `Mark ${money(paymentOverage)}`}</button>
                    : a.unclassifiedOverpayment > 0 ? <strong>{money(a.unclassifiedOverpayment)} unclassified</strong> : <strong>—</strong>}</div>
                  <div><span>New balance</span><strong className={`new-balance${a.newBalance > 0 ? ' balance-owed' : ''}`}>{money(a.newBalance)}</strong></div>
                  <button className="btn ledger-row-save" disabled={!x || pending} aria-busy={isSavingRow(r.accountId) || undefined} onClick={() => save(r)}>
                    {isSavingRow(r.accountId) && <LoadingSpinner />}
                    {isSavingRow(r.accountId) ? 'Saving…' : 'Save'}
                  </button>
                </footer>
              </article>);
          })}
        </div>
      ) : (
        <div className="ledger-table-scroll">
          <table className="ledger-grid-table">
            <thead><tr>
              <th>Customer</th>
              {products.map((product) => <th key={product.id}>{labels[product.code] ?? product.name}</th>)}
              <th>Current sales</th><th>Previous balance</th><th>Overall balance</th>
              <th>{isHistorical ? 'Day payment total' : 'Payment'}</th><th>Change</th><th>New balance</th><th />
            </tr></thead>
            <tbody>{visibleRows.map((r, index) => {
              const x = d[r.accountId];
              const charges = rowCharges.get(r.accountId) ?? 0;
              const account = computeAccount({
                previousBalance: opening(r),
                charges,
                payment: paymentFor(r),
                markedAsChange: markedChangeFor(r),
              });
              const paymentOverage = isHistorical
                ? account.potentialOverpayment
                : Math.max(account.potentialOverpayment - Math.max(r.paid - account.overallBalance, 0), 0);
              return (
                <tr
                  key={r.accountId}
                  className={draggingCustomer === r.customerId ? 'is-dragging' : ''}
                  onDragOver={(event) => event.preventDefault()}
                  onDrop={(event) => handleDrop(event, r.customerId)}
                >
                  <th scope="row"><div className="ledger-table-customer">{rowOrderControls(r, index)}<span>{r.name}</span></div></th>
                  {products.map((product) => (
                    <td key={product.id}>
                      <input
                        className="inp ledger-table-input"
                        type="number"
                        min={0}
                        step={product.code === 'balde' ? 0.25 : product.pricing_mode === 'manual_amount' ? 0.01 : 1}
                        inputMode="decimal"
                        aria-label={`${labels[product.code] ?? product.name} for ${r.name}`}
                        value={inputValue(val(r, product))}
                        onChange={(event) => updateValue(r, product, event.target.value)}
                        disabled={pending}
                      />
                    </td>
                  ))}
                  <td className="ledger-table-money">{money(charges)}</td>
                  <td>
                    <input className="inp ledger-table-input" type="number" min={0} step={0.01} inputMode="decimal"
                      aria-label={`Previous balance for ${r.name}`} value={inputValue(opening(r))} disabled={pending}
                      onChange={(event) => {
                        const next = event.target.value === '' ? 0 : Number(event.target.value);
                        if (!Number.isFinite(next) || next < 0) return;
                        edit(r, (state) => ({ ...state, opening: next }));
                      }} />
                  </td>
                  <td className="ledger-table-money">{money(account.overallBalance)}</td>
                  <td>
                    <input className="inp ledger-table-input" type="number" min={0} step={0.01} inputMode="decimal"
                      aria-label={`Payment for ${r.name}`}
                      value={inputValue(isHistorical ? paymentFor(r) : x?.payment ?? 0)} disabled={pending}
                      onChange={(event) => {
                        const next = event.target.value === '' ? 0 : Number(event.target.value);
                        if (!Number.isFinite(next) || next < 0) return;
                        edit(r, (state) => isHistorical ? ({ ...state, paymentTotal: next }) : ({ ...state, payment: next }));
                      }} />
                  </td>
                  <td>
                    {paymentOverage > 0 && (isHistorical ? paymentFor(r) > 0 : (x?.payment ?? 0) > 0)
                      ? <button type="button" className={`btn${markedChangeFor(r) ? ' marked-change' : ' sec'}`} disabled={pending}
                          onClick={() => edit(r, (state) => ({ ...state, mark: !state.mark }))}>
                          {markedChangeFor(r) ? `✓ ${money(paymentOverage)}` : `Mark ${money(paymentOverage)}`}
                        </button>
                      : account.unclassifiedOverpayment > 0 ? <span>{money(account.unclassifiedOverpayment)} unclassified</span> : '—'}
                  </td>
                  <td className={`ledger-table-money${account.newBalance > 0 ? ' balance-owed' : ''}`}>{money(account.newBalance)}</td>
                  <td><button type="button" className="btn ledger-table-save" disabled={!x || pending} aria-busy={isSavingRow(r.accountId) || undefined} onClick={() => save(r)}>
                    {isSavingRow(r.accountId) && <LoadingSpinner />}
                    {isSavingRow(r.accountId) ? 'Saving…' : 'Save'}
                  </button></td>
                </tr>
              );
            })}</tbody>
          </table>
        </div>
      )}
      {showFormula && <section className="soya-formula-card">
          <div className="soya-formula">
            <span>Total Balde: <strong>{quantity(totalBalde)}</strong></span>
            <span className="formula-separator">|</span>
            {canEditFormula && editingFormula ? (
              <form onSubmit={submitFormula} className="soya-formula-editor">
                <span>Soya Beans: (<strong>{quantity(totalBalde)}</strong> ×</span>
                <input className="inp formula-input" type="number" min={0} step="any" required name="multiplier"
                  aria-label="Soya bean multiplier" value={multiplierDraft}
                  onChange={(e) => setMultiplierDraft(e.target.value)} />
                <span>) +</span>
                <input className="inp formula-input" type="number" min={0} step="any" required name="adder"
                  aria-label="Soya bean adder" value={adderDraft}
                  onChange={(e) => setAdderDraft(e.target.value)} />
                <span>=</span>
                <strong className="formula-result">{soyaBeans === null ? '—' : quantity(soyaBeans)}</strong>
                <button className="btn" type="submit" disabled={!formulaDirty || !formulaPreviewValid || pending} aria-busy={busyAction?.kind === 'formula' || undefined}>
                  {busyAction?.kind === 'formula' && <LoadingSpinner />}{busyAction?.kind === 'formula' ? 'Saving…' : 'Save formula'}
                </button>
                <button className="btn sec" type="button" disabled={pending} onClick={cancelFormulaEdit}>Cancel</button>
                {formulaMessage && <span role="status">{formulaMessage}</span>}
              </form>
            ) : (
              <span>Soya Beans: (<strong>{quantity(totalBalde)}</strong> × {quantity(formula.multiplier)}) + {quantity(formula.adder)} = <strong className="formula-result">{quantity(formula.multiplier * totalBalde + formula.adder)}</strong>
                {canEditFormula && <button className="btn sec formula-edit-button" type="button" aria-label="Edit Soya bean formula" title="Edit Soya bean formula" disabled={pending} onClick={() => { setFormulaMessage(''); setEditingFormula(true); }}>
                  <svg viewBox="0 0 16 16" aria-hidden="true"><path d="M11.5 2.5a1.4 1.4 0 0 1 2 2L6 12l-3 1 1-3 7.5-7.5Z" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinejoin="round" /><path d="m10.5 3.5 2 2" fill="none" stroke="currentColor" strokeWidth="1.4" /></svg>
                </button>}
                {formulaMessage && <span className="formula-message" role="status">{formulaMessage}</span>}
              </span>
            )}
          </div>
        </section>}
    </div>
  );
}
