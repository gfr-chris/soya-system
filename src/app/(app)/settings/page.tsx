import { requireUser } from '@/lib/auth';
import { savePrices, saveFormula } from '@/features/admin/actions';
import SubmitButton from '@/components/SubmitButton';

export default async function Settings() {
  const { sb } = await requireUser('admin');
  const [{ data: prods }, { data: f }] = await Promise.all([
    sb.from('products').select('*').order('sort_order'), sb.from('app_settings').select('value_json').eq('key', 'soya_bean_formula').maybeSingle()]);
  const fm = f?.value_json ?? { multiplier: 1, adder: 0 };
  return (
    <div className="page-stack settings-page">
      <div className="page-heading"><div><p className="eyebrow">SYSTEM CONFIGURATION</p><h1>Settings</h1></div></div>
      <form action={savePrices} className="card grid gap-2">
        <h2>Prices &amp; thresholds</h2>
        <p className="muted-copy settings-note">Price changes apply to new ledger lines. Saved lines keep their original unit-price snapshot.</p>
        <div className="settings-price-header" aria-hidden="true">
          <span>Product</span><span>Price</span><span>Reorder threshold</span>
        </div>
        {(prods ?? []).map((p: any) => (
          <div key={p.id} className="settings-price-row">
            <strong className="settings-product-name">{p.name}</strong>
            {p.pricing_mode === 'unit_price' ? (
              <label className="settings-currency-field">
                <span aria-hidden="true">₱</span>
                <input className="inp settings-number-input" type="number" min={0} step="0.01" name={`price_${p.id}`} defaultValue={p.current_price ?? 0} aria-label={`${p.name} price`} />
              </label>
            ) : <span className="settings-manual-value">Manual amount</span>}
            {p.stock_tracked
              ? <input className="inp settings-number-input" type="number" min={0} name={`thr_${p.id}`} defaultValue={p.reorder_threshold ?? 0} aria-label={`${p.name} reorder threshold`} />
              : <span className="settings-not-tracked">—</span>}
          </div>))}
        <SubmitButton pendingText="Saving…">Save prices</SubmitButton>
      </form>
      <form action={saveFormula} className="card settings-formula">
        <h2>Soya bean formula</h2>
        <div className="settings-formula-fields">
          <label><span>Multiplier</span><input className="inp settings-number-input" name="multiplier" type="number" min={0} step="any" required defaultValue={fm.multiplier} aria-label="Soya bean multiplier" /></label>
          <span className="settings-formula-operator">× Balde +</span>
          <label><span>Adder</span><input className="inp settings-number-input" name="adder" type="number" min={0} step="any" required defaultValue={fm.adder} aria-label="Soya bean adder" /></label>
          <SubmitButton pendingText="Saving…">Save formula</SubmitButton>
        </div>
      </form>
    </div>
  );
}
