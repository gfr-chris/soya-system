import { requireUser } from '@/lib/auth';
import { saveFormula } from '@/features/admin/actions';
import PriceSettingsForm from '@/features/admin/PriceSettingsForm';
import SubmitButton from '@/components/SubmitButton';

export default async function Settings() {
  const { sb } = await requireUser('admin');
  const [{ data: prods }, { data: f }] = await Promise.all([
    sb.from('products').select('*').order('sort_order'), sb.from('app_settings').select('value_json').eq('key', 'soya_bean_formula').maybeSingle()]);
  const fm = f?.value_json ?? { multiplier: 1, adder: 0 };
  return (
    <div className="page-stack settings-page">
      <div className="page-heading"><div><p className="eyebrow">SYSTEM CONFIGURATION</p><h1>Settings</h1></div></div>
      <PriceSettingsForm products={(prods ?? []).filter((product: any) => product.active || product.code === 'soya_beans_stock')} />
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
