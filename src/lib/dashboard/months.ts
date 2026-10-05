// Чистые помощники дашбордов: окно месяцев для трендов и шкала графика.
// Даты — строки ISO "YYYY-MM-DD" и Date.UTC, без локального пояса:
// «сегодня» приходит снаружи (todayIn организации), здесь часов нет.

export type TrendMonth = {
  month: string; // "YYYY-MM"
  start: string;
  end: string; // последний день месяца, для текущего — today
  current: boolean;
};

const pad = (n: number) => String(n).padStart(2, "0");

/** От старого к новому; последний — текущий месяц, обрезанный по today. */
export function trendMonths(today: string, count = 13): TrendMonth[] {
  const y = Number(today.slice(0, 4));
  const m0 = Number(today.slice(5, 7)) - 1;
  const out: TrendMonth[] = [];
  for (let i = count - 1; i >= 0; i--) {
    // Date.UTC сам переносит отрицательный месяц в прошлый год
    const first = new Date(Date.UTC(y, m0 - i, 1));
    const yy = first.getUTCFullYear();
    const mm = first.getUTCMonth();
    const month = `${yy}-${pad(mm + 1)}`;
    const current = i === 0;
    // день 0 следующего месяца = последний день этого (учитывает високосный февраль)
    const lastDay = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
    out.push({
      month,
      start: `${month}-01`,
      end: current ? today : `${month}-${pad(lastDay)}`,
      current,
    });
  }
  return out;
}

/**
 * Деления оси от 0 до потолка с круглым шагом 1·2·5×10ⁿ, не больше
 * maxDivisions делений. Шаг не меньше 1: считаем штуки и километры.
 */
export function niceTicks(max: number, maxDivisions = 4): number[] {
  if (!Number.isFinite(max) || max <= 0) return [0, 1];
  let step = 1;
  search: for (let pow = 1; ; pow *= 10) {
    for (const k of [1, 2, 5]) {
      if (Math.ceil(max / (k * pow)) <= maxDivisions) {
        step = k * pow;
        break search;
      }
    }
  }
  const n = Math.ceil(max / step);
  return Array.from({ length: n + 1 }, (_, i) => i * step);
}

/** Пересечение периода с месяцем; открытый `to` (null) = конец месяца. */
export function clipDays(
  from: string,
  to: string | null,
  m: Pick<TrendMonth, "start" | "end">,
): [string, string] | null {
  const start = from > m.start ? from : m.start;
  const end = to !== null && to < m.end ? to : m.end;
  // ISO-строки сравниваются лексикографически как даты
  return start <= end ? [start, end] : null;
}
