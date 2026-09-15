// src/lib/scheduling/year-plan.ts — annual absence plan: days off per employee per
// month for a given year. Pure (no I/O); periods are clamped to the year.
//
// Считаем ДНИ, КОТОРЫЕ СПИСЫВАЮТСЯ, а не календарные. До 14.09 проход шёл по
// суткам подряд, и отпуск с 1 по 25 сентября показывался как «25 дн.», хотя с
// баланса уходило 19: выходные не списываются. Человек сравнивал 25 с
// положенными 28 и делал неверный вывод — два разных числа про один отпуск на
// одном экране. Правило одно на весь проект: `dayCountsAsLeave`.
import { dayCountsAsLeave, type AbsencePeriod } from "./absence";
import type { VacationWeek } from "@/types/database";

export type YearPlanRow = {
  employee_id: string;
  perMonth: number[]; // length 12, Jan..Dec
  total: number;
};

const DAY = 86_400_000;

export function buildYearPlan(
  periods: AbsencePeriod[],
  year: number,
  week: VacationWeek = "mon_fri",
  holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): YearPlanRow[] {
  const byEmp = new Map<string, number[]>();
  const yStart = Date.UTC(year, 0, 1);
  const yEnd = Date.UTC(year, 11, 31);

  for (const p of periods) {
    const startMs = Date.parse(`${p.starts_on}T00:00:00Z`);
    // Открытый период (без даты конца) — человек всё ещё отсутствует, как и
    // в месячном календаре (absentEmployeesInRange). Раньше годовая сетка
    // считала его одним днём, и на одном экране было два ответа.
    const endMs = p.ends_on ? Date.parse(`${p.ends_on}T00:00:00Z`) : yEnd;
    if (Number.isNaN(startMs)) continue;

    let t = Math.max(startMs, yStart);
    const e = Math.min(Number.isNaN(endMs) ? startMs : endMs, yEnd);
    if (t > e) continue;

    let arr = byEmp.get(p.employee_id);
    if (!arr) {
      arr = new Array(12).fill(0);
      byEmp.set(p.employee_id, arr);
    }
    for (; t <= e; t += DAY) {
      const day = new Date(t);
      if (!dayCountsAsLeave(day.toISOString().slice(0, 10), week, holidays)) continue;
      arr[day.getUTCMonth()]++;
    }
  }

  return [...byEmp.entries()].map(([employee_id, perMonth]) => ({
    employee_id,
    perMonth,
    total: perMonth.reduce((a, b) => a + b, 0),
  }));
}
