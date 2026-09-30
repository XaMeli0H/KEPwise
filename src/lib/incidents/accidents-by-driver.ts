// src/lib/incidents/accidents-by-driver.ts — «кто чаще попадает в ДТП» за период
// (30.09, владелец: «так же по водителям, как в штрафах»).
//
// Правила те же, что у штрафов (by-driver.ts): день ДТП — в поясе фирмы, ошибочные
// (voided_at) не считаются, строки без названного водителя — одной группой.
// Расходы фирмы — `company_amount` (сколько фирма заплатила сама); пусто — не ноль,
// а «не внесено», поэтому считаем и сколько дел с внесённой суммой.
import { todayIn } from "@/lib/i18n/datetime";
import type { AccidentFault, FineDriverSource } from "@/types/database";

export interface AccidentForStats {
  driver_id: string | null;
  driver_source: FineDriverSource | null;
  occurred_at: string;
  fault: AccidentFault;
  company_amount: number | null;
  voided_at: string | null;
}

export interface DriverAccidentStats {
  /** `null` — ДТП без названного водителя, одной группой. */
  driverId: string | null;
  count: number;
  byFault: Record<AccidentFault, number>;
  /** Сумма `company_amount` там, где она внесена. */
  companyCost: number;
  /** Сколько дел с внесённой суммой — «0 €» при пустых полях было бы враньём. */
  costKnown: number;
  /** Подставлено нынешним водителем (журнала закреплений на тот день не было). */
  currentSourceCount: number;
}

export function accidentStatsByDriver(
  rows: readonly AccidentForStats[],
  from: string,
  to: string,
  tz: string,
): DriverAccidentStats[] {
  const by = new Map<string, DriverAccidentStats>();
  for (const r of rows) {
    if (r.voided_at) continue;
    const day = todayIn(tz, new Date(r.occurred_at));
    if (day < from || day > to) continue;
    const key = r.driver_id ?? "";
    let s = by.get(key);
    if (!s) {
      s = {
        driverId: r.driver_id,
        count: 0,
        byFault: { ours: 0, third_party: 0, unknown: 0 },
        companyCost: 0,
        costKnown: 0,
        currentSourceCount: 0,
      };
      by.set(key, s);
    }
    s.count++;
    s.byFault[r.fault]++;
    if (r.company_amount != null) {
      s.companyCost += r.company_amount;
      s.costKnown++;
    }
    if (r.driver_source === "current") s.currentSourceCount++;
  }
  // Число ДТП вниз, при равенстве — по нашей вине, затем расходы, затем id:
  // без последнего два захода на один список давали бы разный порядок.
  return [...by.values()].sort(
    (a, b) =>
      b.count - a.count ||
      b.byFault.ours - a.byFault.ours ||
      b.companyCost - a.companyCost ||
      (a.driverId ?? "").localeCompare(b.driverId ?? ""),
  );
}

/**
 * Строка «расходы фирмы» в карточке водителя (QA 30.09, F9c). `null` — ни в одном
 * деле сумма не внесена: пусто, а не «0 €». Внесённый НОЛЬ — это ответ («фирма не
 * платила»), и он показывается нулём, а не прочерком. Внесено не везде — сумма
 * частичная, и экран говорит «внесено в 1 из 3», иначе 500 € прочли бы как итог.
 */
export function accidentCostLine(
  r: Pick<DriverAccidentStats, "count" | "companyCost" | "costKnown">,
): { amount: number; known: number; of: number; partial: boolean } | null {
  if (r.costKnown <= 0) return null;
  return { amount: r.companyCost, known: r.costKnown, of: r.count, partial: r.costKnown < r.count };
}
