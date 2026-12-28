'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import SubmitButton from '@/components/SubmitButton';
import { getStockUnitOptions } from './data';

type StockRow = { id: string; code: string; name: string };
type Props = {
  stock: StockRow[];
  action: (formData: FormData) => void | Promise<void>;
};

export default function StockAdjustmentForm({ stock, action }: Props) {
  const [productId, setProductId] = useState(stock[0]?.id ?? '');
  const selectedProduct = stock.find((item) => item.id === productId) ?? stock[0];
  const options = useMemo(() => selectedProduct ? getStockUnitOptions(selectedProduct.code) : [], [selectedProduct]);
  const [unit, setUnit] = useState(options[0]?.value ?? '');
  const [movementType, setMovementType] = useState('opening');
  const qtyInputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    const onSelectProduct = (event: Event) => {
      const detail = (event as CustomEvent<{ productId: string; movementType?: 'opening' | 'manual_adjustment' }>).detail;
      if (!detail?.productId) return;
      const targetProduct = stock.find((item) => item.id === detail.productId);
      if (!targetProduct) return;
      setProductId(targetProduct.id);
      setUnit(getStockUnitOptions(targetProduct.code)[0]?.value ?? '');
      if (detail.movementType) setMovementType(detail.movementType);
      window.requestAnimationFrame(() => qtyInputRef.current?.focus());
    };
    window.addEventListener('soya:select-stock-product', onSelectProduct);
    return () => window.removeEventListener('soya:select-stock-product', onSelectProduct);
  }, [stock]);

  const selectedUnit = options.find((option) => option.value === unit) ?? options[0];
  const baseUnit = selectedProduct?.code.startsWith('cup_') ? 'cup'
    : selectedProduct?.code === 'sugar' ? 'packet'
      : selectedProduct?.code === 'bottle' ? 'piece' : 'kg';
  const conversionHint = selectedUnit
    ? `1 ${unit} = ${selectedUnit.factor} ${selectedUnit.factor === 1 ? baseUnit : `${baseUnit}s`}`
    : '';

  return (
    <form id="record-stock" action={action} className="card inventory-adjustment">
      <div className="inventory-adjustment-heading">
        <p className="eyebrow">STOCK ENTRY</p>
        <h2>Record stock</h2>
        <p className="muted-copy">Opening counts set the on-hand total. Adjustments add to or subtract from it.</p>
      </div>
      <div className="inventory-form-grid">
        <label><span>Item</span><select className="inp" name="product" value={productId}
          onChange={(event) => {
            const nextId = event.target.value;
            const nextProduct = stock.find((item) => item.id === nextId);
            setProductId(nextId);
            setUnit(nextProduct ? getStockUnitOptions(nextProduct.code)[0]?.value ?? '' : '');
          }}>
          {stock.map((item) => <option key={item.id} value={item.id}>{item.name}</option>)}
        </select></label>
        <label><span>Entry type</span><select className="inp" name="type" value={movementType}
          onChange={(event) => setMovementType(event.target.value)}>
          <option value="opening">Opening count</option>
          <option value="manual_adjustment">Manual adjustment</option>
        </select></label>
        <label><span>Quantity unit</span><select className="inp" name="unit" value={unit}
          onChange={(event) => setUnit(event.target.value)}>
          {options.map((option) => <option key={option.value} value={option.value}>{option.label}</option>)}
        </select></label>
        <label><span>{movementType === 'opening' ? 'Count' : 'Change (+ / −)'}</span>
          <input ref={qtyInputRef} className="inp" name="qty" type="number" step="any" min={movementType === 'opening' ? 0 : undefined}
            placeholder={movementType === 'opening' ? 'Enter current stock' : 'Enter quantity change'} required />
        </label>
        <label className="inventory-note-field"><span>Note</span><input className="inp" name="note" placeholder="Optional reason or reference" /></label>
      </div>
      <div className="inventory-submit">
        <p className="inventory-conversion-hint">{conversionHint}</p>
        <label className="check-line"><input type="checkbox" name="confirm" required /> Confirm stock entry</label>
        <SubmitButton pendingText="Saving…">Save stock</SubmitButton>
      </div>
    </form>
  );
}
