// src/lib/marktzugang/headcount.ts — число занятых для § 6 Abs. 2 S. 2 PostG. No I/O.
// Закон спрашивает «Zahl der Beschäftigten und die Bedingungen der Arbeitsverträge»,
// то есть срез на дату по категориям занятости, а не среднегодовое значение.
import type { EmploymentType } from "@/types/database";

export type HeadcountEmployee = {
  employment_type: EmploymentType;
  employed_since: string | null; // YYYY-MM-DD; null = «давно»
  employed_until: string | null; // YYYY-MM-DD; null = работает
  archived_at: string | null;    // запасная дата ухода для записей без employed_until
};

export type Headcounts = Record<EmploymentType, number>;

// Record<EmploymentType, true> — компилятор требует ровно все значения enum:
// новое значение без строки здесь = ошибка сборки, а не молчаливый ноль на проде.
const CATEGORY_SET: Record<EmploymentType, true> = {
  full_time: true,
  part_time: true,
  mini_job: true,
  temporary: true,
  lent_out: true,
  borrowed: true,
  managing_director: true,
  unknown: true,
};
const CATEGORIES = Object.keys(CATEGORY_SET) as EmploymentType[];

export function emptyHeadcounts(): Headcounts {
  return Object.fromEntries(CATEGORIES.map((c) => [c, 0])) as Headcounts;
}

/** Сколько человек занято на дату, по категориям занятости. */
export function headcountOn(employees: HeadcountEmployee[], today: string): Headcounts {
  const out = emptyHeadcounts();
  for (const e of employees) {
    const start = e.employed_since ?? "0000-01-01";
    if (start > today) continue;
    const end = e.employed_until ?? (e.archived_at ? e.archived_at.slice(0, 10) : null);
    if (end !== null && end < today) continue;
    out[e.employment_type]++;
  }
  return out;
}
