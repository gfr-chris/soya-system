const WEEK_MS = 7 * 24 * 60 * 60 * 1000;
const RECENCY_HALF_LIFE_WEEKS = 8;
const TREND_DAMPING = 0.86;

export type FinancialHistoryPoint = {
  startsAt: string;
  endsAt: string;
  sales: number;
  collections: number;
  expenses: number;
  expensesReviewed: boolean;
  outstanding: number;
};

export type ForecastRange = { estimate: number; low: number; high: number };
export type ForecastHorizon = {
  sales: ForecastRange;
  collections: ForecastRange;
  expenses: ForecastRange | null;
  profit: ForecastRange | null;
};

export type FinancialOutlook = {
  periodsUsed: number;
  expensePeriodsUsed: number;
  latestPeriodEnd: string;
  latestPeriodAgeWeeks: number;
  confidence: string;
  expenseConfidence: string | null;
  fourWeeks: ForecastHorizon;
  sixWeeks: ForecastHorizon;
};

type RatePoint = { x: number; rate: number; weight: number };
type RateModel = { level: number; trend: number; residualStdDev: number };

function makeRatePoints(history: FinancialHistoryPoint[], field: 'sales' | 'collections' | 'expenses', asOf: number): RatePoint[] {
  return history.flatMap((period) => {
    const start = Date.parse(period.startsAt);
    const end = Date.parse(period.endsAt);
    const amount = Number(period[field]);
    if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start || !Number.isFinite(amount)) return [];
    const durationWeeks = Math.max((end - start) / WEEK_MS, 1 / 7);
    const midpoint = start + (end - start) / 2;
    const ageWeeks = Math.max((asOf - midpoint) / WEEK_MS, 0);
    const weight = Math.pow(0.5, ageWeeks / RECENCY_HALF_LIFE_WEEKS);
    return [{ x: -ageWeeks, rate: Math.max(amount, 0) / durationWeeks, weight }];
  }).sort((a, b) => a.x - b.x);
}

function fitDampedRate(points: RatePoint[]): RateModel {
  if (points.length === 0) return { level: 0, trend: 0, residualStdDev: 0 };
  const totalWeight = points.reduce((sum, point) => sum + point.weight, 0);
  const meanX = points.reduce((sum, point) => sum + point.x * point.weight, 0) / totalWeight;
  const meanY = points.reduce((sum, point) => sum + point.rate * point.weight, 0) / totalWeight;
  const varianceX = points.reduce((sum, point) => sum + point.weight * (point.x - meanX) ** 2, 0);
  const covariance = points.reduce((sum, point) => sum + point.weight * (point.x - meanX) * (point.rate - meanY), 0);
  let trend = varianceX > 0.0001 ? covariance / varianceX : 0;
  let level = meanY - trend * meanX;
  level = Math.max(level, 0);

  const scale = Math.max(level, meanY, 1);
  trend = Math.max(-scale * 0.16, Math.min(scale * 0.16, trend));
  const residualVariance = points.reduce((sum, point) => {
    const fitted = level + trend * point.x;
    return sum + point.weight * (point.rate - fitted) ** 2;
  }, 0) / totalWeight;
  return { level, trend, residualStdDev: Math.sqrt(Math.max(residualVariance, 0)) };
}

function projectRate(points: RatePoint[], horizonWeeks: number, staleWeeks: number): ForecastRange {
  const model = fitDampedRate(points);
  let dampedTrend = 0;
  let estimate = 0;
  for (let week = 1; week <= horizonWeeks; week += 1) {
    dampedTrend += Math.pow(TREND_DAMPING, week);
    estimate += Math.max(0, model.level + model.trend * dampedTrend);
  }
  const relativeFloor = points.length < 2 ? 0.4 : points.length < 4 ? 0.3 : points.length < 8 ? 0.22 : 0.14;
  const statisticalMargin = model.residualStdDev * 1.5 * Math.sqrt(horizonWeeks);
  const staleMargin = estimate * Math.min(0.6, staleWeeks * 0.035);
  const margin = Math.max(statisticalMargin, estimate * relativeFloor + staleMargin);
  return {
    estimate,
    low: Math.max(0, estimate - margin),
    high: estimate + margin,
  };
}

function makeHorizon(
  salesPoints: RatePoint[],
  collectionPoints: RatePoint[],
  expensePoints: RatePoint[],
  staleWeeks: number,
  expenseStaleWeeks: number,
  weeks: number,
): ForecastHorizon {
  const sales = projectRate(salesPoints, weeks, staleWeeks);
  const collections = projectRate(collectionPoints, weeks, staleWeeks);
  const expenses = expensePoints.length > 0 ? projectRate(expensePoints, weeks, expenseStaleWeeks) : null;
  return {
    sales,
    collections,
    expenses,
    profit: expenses ? {
        estimate: sales.estimate - expenses.estimate,
        low: sales.low - expenses.high,
        high: sales.high - expenses.low,
      } : null,
  };
}

/** Recency-weighted weekly run-rate with a capped, damped trend and a planning range. */
export function forecastFinancialOutlook(history: FinancialHistoryPoint[], asOf = new Date()): FinancialOutlook | null {
  if (history.length === 0) return null;
  const asOfTime = asOf.getTime();
  const ordered = [...history].sort((a, b) => Date.parse(a.endsAt) - Date.parse(b.endsAt));
  const valid = ordered.filter((period) => {
    const start = Date.parse(period.startsAt);
    const end = Date.parse(period.endsAt);
    return Number.isFinite(start) && Number.isFinite(end) && end > start;
  });
  if (valid.length === 0) return null;
  const latestPeriod = valid[valid.length - 1];
  const latestPeriodAgeWeeks = Math.max((asOfTime - Date.parse(latestPeriod.endsAt)) / WEEK_MS, 0);
  const expenseHistory = valid.filter((period) => period.expensesReviewed);
  const latestExpensePeriod = expenseHistory[expenseHistory.length - 1];
  const expenseHistoryAgeWeeks = latestExpensePeriod
    ? Math.max((asOfTime - Date.parse(latestExpensePeriod.endsAt)) / WEEK_MS, 0)
    : 0;
  const salesPoints = makeRatePoints(valid, 'sales', asOfTime);
  const collectionPoints = makeRatePoints(valid, 'collections', asOfTime);
  const expensePoints = makeRatePoints(expenseHistory, 'expenses', asOfTime);
  const confidence = latestPeriodAgeWeeks > 8
    ? 'History is old'
    : valid.length < 3
      ? 'Limited history'
      : valid.length < 8
        ? 'Developing history'
        : 'Stronger history';
  const expenseConfidence = expenseHistory.length === 0
    ? null
    : expenseHistoryAgeWeeks > 8
      ? 'Expense history is old'
      : expenseHistory.length < 3
        ? 'Limited expense history'
        : expenseHistory.length < 8
          ? 'Developing expense history'
          : 'Stronger expense history';

  return {
    periodsUsed: valid.length,
    expensePeriodsUsed: expenseHistory.length,
    latestPeriodEnd: latestPeriod.endsAt,
    latestPeriodAgeWeeks,
    confidence,
    expenseConfidence,
    fourWeeks: makeHorizon(salesPoints, collectionPoints, expensePoints, latestPeriodAgeWeeks, expenseHistoryAgeWeeks, 4),
    sixWeeks: makeHorizon(salesPoints, collectionPoints, expensePoints, latestPeriodAgeWeeks, expenseHistoryAgeWeeks, 6),
  };
}
