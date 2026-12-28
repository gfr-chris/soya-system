import { stockStatus } from '@/lib/domain/ledger';

type Movement = { product_id: string; quantity_delta: number | string; created_at: string };
type StockSummary = { count: number; last: string };
type StockCode = `cup_${string}` | 'sugar' | 'bottle' | 'soya_beans_stock';
export type StockRow = {
  id: string;
  code: string;
  name: string;
  reorder_threshold: number | null;
  count: number | null;
  usedLastPeriod: number;
  last: string | null;
  status: 'ok' | 'low' | 'out';
};

const stockUnits: Record<string, { primary: string; base: string; factor: number }> = {
  cup_3oz: { primary: 'pack', base: 'cups', factor: 50 },
  cup_5oz: { primary: 'pack', base: 'cups', factor: 50 },
  cup_6oz: { primary: 'pack', base: 'cups', factor: 50 },
  cup_7oz: { primary: 'pack', base: 'cups', factor: 50 },
  cup_8oz: { primary: 'pack', base: 'cups', factor: 50 },
  cup_10oz: { primary: 'pack', base: 'cups', factor: 50 },
  sugar: { primary: 'packet', base: 'packets', factor: 1 },
  bottle: { primary: 'bundle', base: 'pcs', factor: 220 },
  soya_beans_stock: { primary: 'sack', base: 'kg', factor: 50 },
};

export type StockUnitOption = { value: string; label: string; factor: number };

export function getStockUnitOptions(code: string): StockUnitOption[] {
  if (code.startsWith('cup_')) return [
    { value: 'pack', label: 'Packs (50 cups)', factor: 50 },
    { value: 'pc', label: 'Individual cups', factor: 1 },
  ];
  if (code === 'sugar') return [{ value: 'packet', label: 'Individual packets', factor: 1 }];
  if (code === 'bottle') return [
    { value: 'bundle', label: 'Bundles (220 pcs)', factor: 220 },
    { value: 'pc', label: 'Individual pieces', factor: 1 },
  ];
  if (code === 'soya_beans_stock') return [
    { value: 'sack', label: 'Sacks (50 kg)', factor: 50 },
    { value: 'kg', label: 'Kilograms', factor: 1 },
  ];
  return [];
}

const compactNumber = (value: number) => new Intl.NumberFormat('en-PH', {
  maximumFractionDigits: 2,
}).format(value);

export function formatStockQuantity(code: string, rawQuantity: number | null) {
  if (rawQuantity === null) return { main: 'Not counted', detail: 'Record an opening count to begin tracking' };
  const unit = stockUnits[code] ?? { primary: 'unit', base: 'units', factor: 1 };
  const normalized = Math.abs(rawQuantity) < 0.000001 ? 0 : rawQuantity;
  if (unit.factor === 1) return { main: `${compactNumber(normalized)} ${unit.base}`, detail: '' };

  const mainQuantity = normalized / unit.factor;
  const mainUnit = Math.abs(mainQuantity) === 1 ? unit.primary : `${unit.primary}s`;
  const rawUnit = Math.abs(normalized) === 1 ? unit.base.replace(/s$/, '') : unit.base;
  return {
    main: `${compactNumber(mainQuantity)} ${mainUnit}`,
    detail: `${compactNumber(normalized)} ${rawUnit}`,
  };
}

export function formatReorderPoint(code: string, threshold: number | null) {
  if (threshold === null) return '—';
  const unit = stockUnits[code] ?? { primary: 'unit', base: 'units', factor: 1 };
  return `${compactNumber(threshold)} ${Math.abs(threshold) === 1 ? unit.primary : `${unit.primary}s`}`;
}

export function summarizeStockMovements(movements: Movement[]) {
  const summary = new Map<string, StockSummary>();
  for (const movement of movements) {
    const current = summary.get(movement.product_id);
    if (current) {
      current.count += Number(movement.quantity_delta);
      if (Date.parse(movement.created_at) > Date.parse(current.last)) current.last = movement.created_at;
    } else {
      summary.set(movement.product_id, {
        count: Number(movement.quantity_delta),
        last: movement.created_at,
      });
    }
  }
  return summary;
}

async function loadStockRows(sb: any): Promise<StockRow[]> {
  const { data, error } = await sb.rpc('inventory_stock_summary');
  if (error && error.code !== 'PGRST202') throw new Error(error.message);
  if (error) {
    console.warn('Inventory summary RPC is not installed; apply migration 0016 to enable closed-period usage reporting.');
    const [{ data: products, error: productsError }, { data: movements, error: movementsError }] = await Promise.all([
      sb.from('products').select('id,code,name,reorder_threshold').eq('stock_tracked', true).order('sort_order'),
      sb.from('inventory_movements').select('product_id,quantity_delta,created_at'),
    ]);
    if (productsError) throw new Error(productsError.message);
    if (movementsError) throw new Error(movementsError.message);
    const summaries = summarizeStockMovements(movements ?? []);
    return (products ?? []).map((product: any) => {
      const movement = summaries.get(product.id);
      const count = movement?.count ?? null;
      const code = String(product.code) as StockCode;
      const unit = stockUnits[code] ?? { primary: 'unit', base: 'units', factor: 1 };
      return {
        id: product.id,
        code,
        name: product.name,
        reorder_threshold: product.reorder_threshold === null ? null : Number(product.reorder_threshold),
        count,
        usedLastPeriod: 0,
        last: movement?.last ?? null,
        status: stockStatus(code, count === null ? null : count / unit.factor, Number(product.reorder_threshold ?? 0)),
      };
    });
  }
  return (data ?? []).map((product: any) => {
    const count = product.stock_count === null ? null : Number(product.stock_count);
    const code = String(product.code) as StockCode;
    const threshold = product.reorder_threshold === null ? null : Number(product.reorder_threshold);
    const unit = stockUnits[code] ?? { primary: 'unit', base: 'units', factor: 1 };
    return {
      id: product.product_id,
      code,
      name: product.name,
      reorder_threshold: threshold,
      count,
      usedLastPeriod: Number(product.used_last_period ?? 0),
      last: product.last_movement,
      status: stockStatus(code, count === null ? null : count / unit.factor, threshold ?? 0),
    };
  });
}

/** Legacy stock shape retained for callers that only need current counts. */
export async function loadStock(sb: any) {
  return (await loadStockRows(sb)).map((row) => ({
    id: row.id,
    code: row.code,
    name: row.name,
    reorder_threshold: row.reorder_threshold,
    count: row.count,
    last: row.last,
    status: row.status,
  }));
}

/** Current counts plus usage from the most recently closed period. */
export async function loadInventoryReport(sb: any) {
  return loadStockRows(sb);
}

export type InventoryMovementLogRow = {
  id: string;
  productId: string;
  productCode: string;
  productName: string;
  movementType: 'opening' | 'manual_adjustment';
  quantityDelta: number;
  formattedQuantity: { main: string; detail: string };
  note: string;
  recordedBy: string;
  createdAt: string;
};

export async function loadRecentInventoryMovements(sb: any, limit = 30): Promise<InventoryMovementLogRow[]> {
  const { data, error } = await sb
    .from('inventory_movements')
    .select('id,product_id,movement_type,quantity_delta,note,created_at,products(code,name),profiles(display_name)')
    .order('created_at', { ascending: false })
    .limit(limit);
  if (error) throw new Error(error.message);

  return (data ?? []).map((row: any) => {
    const productRel = Array.isArray(row.products) ? row.products[0] : row.products;
    const profileRel = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    const code = String(productRel?.code ?? '');
    const delta = Number(row.quantity_delta ?? 0);
    const movementType = row.movement_type === 'opening' ? 'opening' : 'manual_adjustment';
    const absFormatted = formatStockQuantity(code, Math.abs(delta));
    const prefix = movementType === 'opening' ? '' : delta > 0 ? '+' : delta < 0 ? '−' : '';
    return {
      id: String(row.id),
      productId: String(row.product_id),
      productCode: code,
      productName: String(productRel?.name ?? 'Item'),
      movementType,
      quantityDelta: delta,
      formattedQuantity: {
        main: `${prefix}${absFormatted.main}`,
        detail: absFormatted.detail ? `${prefix}${absFormatted.detail}` : '',
      },
      note: String(row.note ?? '').trim(),
      recordedBy: String(profileRel?.display_name ?? 'Admin'),
      createdAt: String(row.created_at),
    };
  });
}
