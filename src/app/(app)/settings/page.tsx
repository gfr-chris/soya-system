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
        {(prods ?? []).map((p: any) => (
          <div key={p.id} className="flex items-center gap-2"><span className="w-40">{p.name}</span>
            {p.pricing_mode === 'unit_price' ? <input className="inp w-24" type="number" min={0} step="0.01" name={`price_${p.id}`} defaultValue={p.current_price ?? 0} aria-label={`${p.name} price`} /> : <em className="text-sm opacity-70">manual ₱ amount</em>}
            {p.stock_tracked && <input className="inp w-24" type="number" min={0} name={`thr_${p.id}`} defaultValue={p.reorder_threshold ?? 0} aria-label={`${p.name} threshold`} />}
          </div>))}
        <SubmitButton pendingText="Saving…">Save prices</SubmitButton>
      </form>
      <form action={saveFormula} className="card flex items-center gap-2">
        <span>Soya bean = Σ Balde ×</span><input className="inp w-20" name="multiplier" type="number" min={0} step="any" required defaultValue={fm.multiplier} aria-label="Soya bean multiplier" />
        <span>+</span><input className="inp w-20" name="adder" type="number" min={0} step="any" required defaultValue={fm.adder} aria-label="Soya bean adder" /><SubmitButton pendingText="Saving…">Save</SubmitButton>
      </form>
    </div>
  );
}
