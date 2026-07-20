// src/lib/pqkep/headcount.ts — чистая логика среднегодовой численности. No I/O.
// Анкета PQ-KEP: «Anzahl der jahresdurchschnittlich beschäftigten Personen»,
// разрез gesamt / im Bereich KEP, категории = employment_type.
import type { EmploymentType } from "@/types/database";

export type HeadcountEmployee = {
  employment_type: EmploymentType;
  is_kep: boolean;
  employed_since: string | null; // YYYY-MM-DD; null = «давно», считается с начала времён
  employed_until: string | null; // YYYY-MM-DD; null = работает
  archived_at: string | null; // fallback-дата ухода для записей без employed_until
};

export type YearHeadcounts = Record<EmploymentType, { total: number; kep: number }>;

const CATEGORIES: EmploymentType[] = [
  "full_time",
  "part_time",
  "mini_job",
  "temporary",
  "lent_out",
  "borrowed",
  "managing_director",
  "unknown",
];

export function emptyYearHeadcounts(): YearHeadcounts {
  return Object.fromEntries(
    CATEGORIES.map((c) => [c, { total: 0, kep: 0 }]),
  ) as YearHeadcounts;
}

function lastDayOfMonth(year: number, month: number): string {
  const d = new Date(Date.UTC(year, month, 0)); // month 1-12 → день 0 следующего = последний
  return d.toISOString().slice(0, 10);
}

/** Среднее по месяцам года; для текущего года — только прошедшие месяцы (по today). */
export function annualAverageHeadcount(
  employees: HeadcountEmployee[],
  year: number,
  today: string,
): YearHeadcounts {
  const todayYear = Number(today.slice(0, 4));
  const monthsInScope =
    year < todayYear ? 12 : year === todayYear ? Number(today.slice(5, 7)) : 0;
  const result = emptyYearHeadcounts();
  if (monthsInScope === 0) return result;

  const sums = emptyYearHeadcounts(); // total/kep как аккумуляторы сумм
  for (let m = 1; m <= monthsInScope; m++) {
    const monthStart = `${year}-${String(m).padStart(2, "0")}-01`;
    const monthEnd = lastDayOfMonth(year, m);
    for (const e of employees) {
      const start = e.employed_since ?? "0000-01-01";
      const end = e.employed_until ?? (e.archived_at ? e.archived_at.slice(0, 10) : null);
      const active = start <= monthEnd && (end === null || end >= monthStart);
      if (!active) continue;
      sums[e.employment_type].total++;
      if (e.is_kep) sums[e.employment_type].kep++;
    }
  }
  for (const c of CATEGORIES) {
    result[c] = {
      total: Math.round(sums[c].total / monthsInScope),
      kep: Math.round(sums[c].kep / monthsInScope),
    };
  }
  return result;
}

export type HeadcountOverrideInput = {
  category: EmploymentType;
  total_count: number | null;
  kep_count: number | null;
};

/** Ручные переопределения (годы до KEPwise): непустое значение замещает расчёт. */
export function applyHeadcountOverrides(
  computed: YearHeadcounts,
  overrides: HeadcountOverrideInput[],
): YearHeadcounts {
  const out = { ...computed };
  for (const o of overrides) {
    out[o.category] = {
      total: o.total_count ?? computed[o.category].total,
      kep: o.kep_count ?? computed[o.category].kep,
    };
  }
  return out;
}
