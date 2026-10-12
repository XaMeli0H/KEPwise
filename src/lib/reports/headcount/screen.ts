// src/lib/reports/headcount/screen.ts — «Численность персонала» на экране (12.10).
//
// Экран показывает один календарный год того же отчёта, что уходит в файл: годы,
// которые можно листать, месяцы года для графика и столбик, чьё число стоит справа.
// Без I/O и без часов: «сегодня» приходит снаружи (пояс фирмы).
import type { TrendMonth } from "@/lib/dashboard/months";
import { HEADCOUNT_MAX_YEARS, monthEnd, type HeadcountYear } from "./model";

const pad = (n: number) => String(n).padStart(2, "0");

/**
 * Годы экрана по возрастанию: с года первого приёма, но не дальше 15 лет назад и
 * не позже текущего (первый приём в будущем — только текущий год).
 */
export function headcountYears(firstStart: string, today: string): number[] {
  const current = Number(today.slice(0, 4));
  const first = Math.max(Math.min(Number(firstStart.slice(0, 4)), current), current - HEADCOUNT_MAX_YEARS + 1);
  return Array.from({ length: current - first + 1 }, (_, i) => first + i);
}

/** Год из адреса: только из списка, иначе — последний (текущий). */
export function resolveHeadcountYear(raw: string | null | undefined, years: readonly number[]): number {
  const n = Number(raw);
  return raw && years.includes(n) ? n : years[years.length - 1];
}

/** Двенадцать месяцев года в форме графика; у текущего месяца конец — сегодня. */
export function headcountYearMonths(year: number, today: string): TrendMonth[] {
  const thisMonth = today.slice(0, 7);
  return Array.from({ length: 12 }, (_, i) => {
    const month = `${year}-${pad(i + 1)}`;
    const current = month === thisMonth;
    return { month, start: `${month}-01`, end: current ? today : monthEnd(year, i + 1), current };
  });
}

/**
 * Месяц, чьё число стоит справа у графика: последний посчитанный (в текущем году
 * это текущий месяц, в прошлом — декабрь). null — в году нет ни одного числа.
 */
export function headcountNowIndex(year: Pick<HeadcountYear, "months">): number | null {
  for (let i = year.months.length - 1; i >= 0; i--) {
    const c = year.months[i];
    if (c !== null && c !== "x") return i;
  }
  return null;
}
