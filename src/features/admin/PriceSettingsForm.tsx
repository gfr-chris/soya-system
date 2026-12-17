'use client';

import { useActionState } from 'react';
import { savePrices, type PriceSaveState } from './actions';
import SubmitButton from '@/components/SubmitButton';

type Product = {
  id: string;
  name: string;
  pricing_mode: 'unit_price' | 'manual_amount';
  current_price: number | null;
  stock_tracked: boolean;
  reorder_threshold: number | null;
};

const initialState: PriceSaveState = { status: 'idle', message: '' };

export default function PriceSettingsForm({ products }: { products: Product[] }) {
  const [state, formAction] = useActionState(savePrices, initialState);

  return (
    <form action={formAction} className="card grid gap-2">
      <h2>Prices &amp; thresholds</h2>
      <p className="muted-copy settings-note">Price changes recalculate saved lines in the open period and apply to new entries. Closed periods keep their saved prices.</p>
      <div className="settings-price-header" aria-hidden="true">
        <span>Product</span><span>Price</span><span>Reorder threshold</span>
      </div>
      {products.map((product) => (
        <div key={product.id} className="settings-price-row">
          <strong className="settings-product-name">{product.name}</strong>
          {product.pricing_mode === 'unit_price' ? (
            <label className="settings-currency-field">
              <span aria-hidden="true">₱</span>
              <input className="inp settings-number-input" type="number" min={0} step="0.01" name={`price_${product.id}`} defaultValue={product.current_price ?? 0} aria-label={`${product.name} price`} />
            </label>
          ) : <span className="settings-manual-value">Manual amount</span>}
          {product.stock_tracked
            ? <input className="inp settings-number-input" type="number" min={0} name={`thr_${product.id}`} defaultValue={product.reorder_threshold ?? 0} aria-label={`${product.name} reorder threshold`} />
            : <span className="settings-not-tracked">—</span>}
        </div>
      ))}
      {state.message && (
        <p className="form-message" role={state.status === 'error' ? 'alert' : 'status'}>
          {state.message}
        </p>
      )}
      <SubmitButton pendingText="Saving…">Save prices</SubmitButton>
    </form>
  );
}
