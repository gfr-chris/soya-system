import { loadStock } from '@/features/inventory/data';
import { loadLedger } from '@/features/ledger/data';
import { computeAccount, currentCharges, soyaBeanSummary } from '@/lib/domain/ledger';
import { forecastFinancialOutlook, type FinancialOutlook, type FinancialHistoryPoint } from './forecast';

export type DashboardSummary = {
  period_label: string;
  customer_count: number | string;
  outstanding: number | string;
  sago_total: number | string;
  balde_quantity: number | string;
  soya_multiplier: number | string;
  soya_adder: number | string;
  low_stock_names: string[] | null;
};

export type PeriodAnalytics = {
  label: string;
  sales: number;
  payments: number;
  outstanding: number;
};

export type ProductAnalytics = {
  name: string;
  amount: number;
};

export type CustomerAnalytics = {
  name: string;
  balance: number;
};

export type ExpenseAnalytics = {
  id: string;
  expense_date: string;
  category: string;
  description: string;
  amount: number;
};

export type DashboardAnalytics = {
  periods: PeriodAnalytics[];
  products: ProductAnalytics[];
  topCustomers: CustomerAnalytics[];
  dueCustomerCount: number;
  collectionRate: number;
  averageBalance: number;
  forecast: FinancialOutlook | null;
  expenseHistoryPeriods: number;
  expenseEntries: ExpenseAnalytics[];
  currentPeriodExpenseTotal: number;
  currentPeriodId: string;
  currentPeriodLabel: string;
  currentExpensesReviewedAt: string | null;
  expenseTrackingReady: boolean;
};

export async function loadDashboardSummary(sb: any): Promise<DashboardSummary> {
  const { data: periodId, error: periodError } = await sb.rpc('ensure_open_period');
  if (periodError) throw new Error(periodError.message);

  const { data: summary, error } = await sb.rpc('dashboard_summary', { p_period_id: periodId }).single();
  if (error && error.code !== 'PGRST202') throw new Error(error.message);
  if (!error) {
    if (!summary) throw new Error('Dashboard summary is unavailable for the open period.');
    return summary as DashboardSummary;
  }

  console.warn('Dashboard summary RPC is not installed; using compatibility queries. Apply migration 0012 to enable aggregation.');
  const [{ period, products, rows }, stock, { data: formula, error: formulaError }] = await Promise.all([
    loadLedger(sb),
    loadStock(sb),
    sb.from('app_settings').select('value_json').eq('key', 'soya_bean_formula').maybeSingle(),
  ]);
  if (formulaError) throw new Error(formulaError.message);

  const balde = products.find((product: any) => product.code === 'balde');
  const sago = products.find((product: any) => product.code === 'sago');
  let outstanding = 0;
  let sagoTotal = 0;
  const baldeQuantities: number[] = [];
  for (const row of rows) {
    const lines = products.map((product: any) => {
      const item = row.items[product.id];
      const value = (item?.value ?? 0) + (product.code === 'balde' ? item?.adjustment ?? 0 : 0);
      return product.pricing_mode === 'manual_amount'
        ? { mode: 'manual_amount' as const, amount: value }
        : { mode: 'unit_price' as const, quantity: value, unitPrice: row.items[product.id]?.price ?? 0 };
    });
    outstanding += computeAccount({
      previousBalance: row.opening,
      charges: currentCharges(lines),
      payment: row.paid,
      markedAsChange: false,
    }).newBalance;
    if (balde) {
      const item = row.items[balde.id];
      baldeQuantities.push((item?.value ?? 0) + (item?.adjustment ?? 0));
    }
    if (sago) sagoTotal += row.items[sago.id]?.value ?? 0;
  }
  const formulaValues = formula?.value_json ?? { multiplier: 1, adder: 0 };
  const lowStock = stock.filter((item: any) => item.status === 'low' || item.status === 'out');

  return {
    period_label: period?.label ?? 'None',
    customer_count: rows.length,
    outstanding,
    sago_total: sagoTotal,
    balde_quantity: baldeQuantities.reduce((total, quantity) => total + quantity, 0),
    soya_multiplier: Number(formulaValues.multiplier),
    soya_adder: Number(formulaValues.adder),
    low_stock_names: lowStock.map((item: any) => item.name),
  };
}

export function dashboardSoyaSummary(summary: DashboardSummary) {
  return soyaBeanSummary(
    [Number(summary.balde_quantity)],
    Number(summary.soya_multiplier),
    Number(summary.soya_adder),
  );
}

export async function loadDashboardAnalytics(sb: any, includeCurrentExpenses = false): Promise<DashboardAnalytics> {
  const closedPeriodsPromise = Promise.resolve(
    sb.from?.('periods')
      ?.select('id,label,starts_at,ends_at,expenses_reviewed_at')
      ?.eq('status', 'closed')
      ?.order('ends_at', { ascending: false })
      ?.limit(52) ?? { data: [], error: null },
  ).catch((error: unknown) => ({ data: null, error }));

  const [{ period, products, rows }, closedPeriodsResult] = await Promise.all([
    loadLedger(sb),
    closedPeriodsPromise,
  ]);

  const productTotals = new Map<string, number>();
  let totalOpening = 0;
  let totalCharges = 0;
  let totalPaid = 0;
  const balances: CustomerAnalytics[] = [];

  for (const row of rows) {
    totalOpening += row.opening;
    totalPaid += row.paid;
    let rowCharges = 0;
    const lines = products.map((product: any) => {
      const item = row.items[product.id];
      const value = (item?.value ?? 0) + (product.code === 'balde' ? item?.adjustment ?? 0 : 0);
      if (value > 0) {
        const amount = product.pricing_mode === 'manual_amount'
          ? value
          : value * (item?.price ?? 0);
        rowCharges += amount;
        productTotals.set(product.name, (productTotals.get(product.name) ?? 0) + amount);
      }
      return product.pricing_mode === 'manual_amount'
        ? { mode: 'manual_amount' as const, amount: value }
        : { mode: 'unit_price' as const, quantity: value, unitPrice: item?.price ?? 0 };
    });
    totalCharges += rowCharges;
    const balance = computeAccount({
      previousBalance: row.opening,
      charges: currentCharges(lines),
      payment: row.paid,
      markedAsChange: false,
    }).newBalance;
    if (balance > 0) balances.push({ name: row.name, balance });
  }

  balances.sort((a, b) => b.balance - a.balance);
  const topCustomers = balances.slice(0, 5);
  const productMix = [...productTotals.entries()]
    .map(([name, amount]) => ({ name, amount }))
    .sort((a, b) => b.amount - a.amount)
    .slice(0, 6);

  const collectible = totalOpening + totalCharges;
  const collectionRate = collectible > 0 ? Math.min((totalPaid / collectible) * 100, 100) : 0;
  const averageBalance = balances.length > 0
    ? balances.reduce((sum, customer) => sum + customer.balance, 0) / balances.length
    : 0;

  let periods: PeriodAnalytics[] = [];
  let forecast: FinancialOutlook | null = null;
  let expenseHistoryPeriods = 0;
  let expenseEntries: ExpenseAnalytics[] = [];
  let currentPeriodExpenseTotal = 0;
  let expenseTrackingReady = true;
  try {
    const { data: closedPeriodRows, error: periodError } = closedPeriodsResult as { data: any[] | null; error: any };
    if (periodError) throw new Error(periodError.message ?? String(periodError));
    const closedPeriodIds = (closedPeriodRows ?? []).map((item: any) => item.id);
    const expensePeriodIds = [...closedPeriodIds, ...(includeCurrentExpenses && period?.id ? [period.id] : [])];

    const [snapshotsResult, expensesResult] = await Promise.all([
      closedPeriodIds.length > 0
        ? sb.from('period_snapshots')
            .select('period_id,summary_totals,created_at')
            .in('period_id', closedPeriodIds)
            .order('created_at', { ascending: false })
            .limit(1000)
        : Promise.resolve({ data: [], error: null }),
      expensePeriodIds.length > 0
        ? Promise.resolve(
            sb.from('business_expenses')
              .select('id,period_id,expense_date,category,description,amount')
              .in('period_id', expensePeriodIds)
              .order('expense_date', { ascending: false }),
          ).catch((error: unknown) => ({ data: null, error }))
        : Promise.resolve({ data: [], error: null }),
    ]);

    if (snapshotsResult.error) throw new Error(snapshotsResult.error.message);
    const snapshots: any[] = snapshotsResult.data ?? [];

    let expenseRows: any[] = [];
    if (expensesResult.error) {
      expenseTrackingReady = false;
    } else {
      expenseRows = expensesResult.data ?? [];
    }

    const latestByPeriod = new Map<string, any>();
    for (const snapshot of snapshots) {
      if (!latestByPeriod.has(snapshot.period_id)) latestByPeriod.set(snapshot.period_id, snapshot);
    }
    const expenseTotals = new Map<string, number>();
    for (const expense of expenseRows) {
      expenseTotals.set(expense.period_id, (expenseTotals.get(expense.period_id) ?? 0) + Number(expense.amount));
    }
    const history: FinancialHistoryPoint[] = [...(closedPeriodRows ?? [])].reverse().flatMap((closedPeriod: any) => {
      const snapshot = latestByPeriod.get(closedPeriod.id);
      if (!snapshot) return [];
      return [{
        startsAt: closedPeriod.starts_at,
        endsAt: closedPeriod.ends_at,
        sales: Number(snapshot.summary_totals?.sales ?? 0),
        collections: Number(snapshot.summary_totals?.payments ?? 0),
        expenses: expenseTotals.get(closedPeriod.id) ?? 0,
        expensesReviewed: expenseTrackingReady && Boolean(closedPeriod.expenses_reviewed_at),
        outstanding: Number(snapshot.summary_totals?.outstanding ?? 0),
      }];
    });
    forecast = forecastFinancialOutlook(history);
    expenseHistoryPeriods = history.filter((item) => item.expensesReviewed).length;
    periods = [...(closedPeriodRows ?? [])].reverse().flatMap((closedPeriod: any) => {
      const snapshot = latestByPeriod.get(closedPeriod.id);
      if (!snapshot) return [];
      return [{
        label: closedPeriod.label,
        sales: Number(snapshot.summary_totals?.sales ?? 0),
        payments: Number(snapshot.summary_totals?.payments ?? 0),
        outstanding: Number(snapshot.summary_totals?.outstanding ?? 0),
      }];
    }).slice(-8);
    if (includeCurrentExpenses && period?.id && expenseTrackingReady) {
      expenseEntries = expenseRows.filter((expense) => expense.period_id === period.id).map((expense) => ({
        id: expense.id,
        expense_date: expense.expense_date,
        category: expense.category,
        description: expense.description,
        amount: Number(expense.amount),
      }));
      currentPeriodExpenseTotal = expenseEntries.reduce((sum, expense) => sum + expense.amount, 0);
    }
  } catch (error) {
    console.warn('Dashboard period analytics could not be loaded.', error);
    periods = [];
    forecast = null;
  }

  if (periods.length === 0 && period) {
    periods = [{
      label: period.label,
      sales: totalCharges,
      payments: totalPaid,
      outstanding: balances.reduce((sum, customer) => sum + customer.balance, 0),
    }];
  }

  return {
    periods,
    products: productMix,
    topCustomers,
    dueCustomerCount: balances.length,
    collectionRate,
    averageBalance,
    forecast,
    expenseHistoryPeriods,
    expenseEntries,
    currentPeriodExpenseTotal,
    currentPeriodId: period?.id ?? '',
    currentPeriodLabel: period?.label ?? 'Open period',
    currentExpensesReviewedAt: period?.expenses_reviewed_at ?? null,
    expenseTrackingReady,
  };
}
