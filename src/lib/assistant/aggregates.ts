// Чистые агрегаты для инструментов трендов чата и платформенного отчёта.
// Вход — уже посчитанные строки (месячный расход собирает execute.ts из
// fuel-audit/monthly-fuel.ts); БД здесь нет.

export interface FuelMonthIn {
  periodMonth: string;
  liters: number;
  km: number | null;
  lPer100: number | null;
  /** Км и расход месяца — пропорцией между показаниями пробега (`MonthlyFuel.estimated`). */
  estimated?: boolean;
}

export interface MonthMetric extends FuelMonthIn {
  /** Изменение л/100км к предыдущему месяцу, %; null если сравнивать не с чем. */
  deltaPct: number | null;
}

export interface VehicleTrend {
  vehicle: string;
  months: MonthMetric[];
  /** Сколько последних месяцев подряд расход растёт (deltaPct > 0). */
  risingStreak: number;
}

export function fuelTrend(vehicle: string, rows: FuelMonthIn[]): VehicleTrend {
  const months: MonthMetric[] = [];
  let prev: number | null = null;
  for (const r of rows) {
    const deltaPct =
      r.lPer100 != null && prev != null && prev > 0
        ? Math.round(((r.lPer100 - prev) / prev) * 1000) / 10
        : null;
    months.push({ ...r, deltaPct });
    if (r.lPer100 != null) prev = r.lPer100;
  }
  let risingStreak = 0;
  for (let i = months.length - 1; i >= 0; i--) {
    const d = months[i].deltaPct;
    if (d != null && d > 0) risingStreak++;
    else if (d != null) break;
    // null-месяцы (дыры) пропускаем: серию не рвём и не наращиваем
  }
  return { vehicle, months, risingStreak };
}

export interface BreakdownGroup {
  key: string;
  count: number;
  sharePct: number;
  byMonth: Record<string, number>;
}

export function complaintsBreakdown(rows: { key: string; month: string }[]): BreakdownGroup[] {
  const total = rows.length;
  const groups = new Map<string, BreakdownGroup>();
  for (const r of rows) {
    const g = groups.get(r.key) ?? { key: r.key, count: 0, sharePct: 0, byMonth: {} };
    g.count += 1;
    g.byMonth[r.month] = (g.byMonth[r.month] ?? 0) + 1;
    groups.set(r.key, g);
  }
  return [...groups.values()]
    .map((g) => ({ ...g, sharePct: Math.round((g.count / total) * 100) }))
    .sort((a, b) => b.count - a.count);
}
