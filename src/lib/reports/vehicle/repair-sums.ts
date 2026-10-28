// Суммы раздела «Ремонты и расходы» и плитки сводки — в одном месте, чтобы число на плитке
// не расходилось со строками раздела (спек Веркштата 11.10).
//
//  * отменённый ремонт в суммы и в счёт плитки не входит: работа не сделана, запчасти
//    вернулись на склад; в разделе он остаётся строкой с причиной;
//  * запчасть без известной цены в сумму не входит — её считаем отдельно, и документ
//    говорит об этом прямо («Summe ohne {n} Positionen mit unbekanntem Preis»);
//  * копейки — по строке запчасти, как в repairTotal экрана.
import { cents, partLineCost } from "@/lib/maintenance/calc";
import type { RepairPartRow, RepairRow } from "./data";

/** Тот же помощник, что у экранов ремонта: одно правило округления. */
export const round2 = cents;

/** Сумма строки запчасти: точная по партиям (`line_total`, 279), иначе количество × цена за единицу. */
export const partLineTotal = (p: Pick<RepairPartRow, "quantity" | "unit_price" | "line_total">) => partLineCost(p);

/**
 * Цена за единицу округлена для показа, а сумма точная по партиям (1 × 2,50 + 2 × 3,00 = 8,50,
 * а 3 × 2,83 = 8,49): в печати такую цену помечаем «~», иначе строка читается как
 * арифметическая ошибка.
 */
export const approxUnitPrice = (p: Pick<RepairPartRow, "quantity" | "unit_price" | "line_total">): boolean =>
  Math.abs(cents(p.quantity * p.unit_price) - partLineTotal(p)) >= 0.005;

export type RepairSums = {
  /** Ремонты в сумме (без отменённых). */
  counted: RepairRow[];
  labor: number;
  parts: number;
  /** Запчасти с неизвестной ценой по ремонтам в сумме — в `parts` не входят. */
  unknownPrice: number;
};

export function repairSums(repairs: RepairRow[], parts: RepairPartRow[]): RepairSums {
  const counted = repairs.filter((r) => r.status !== "cancelled");
  const ids = new Set(counted.map((r) => r.id));
  const live = parts.filter((p) => ids.has(p.repair_id));
  return {
    counted,
    labor: round2(counted.reduce((s, r) => s + r.labor_cost, 0)),
    parts: round2(live.filter((p) => p.price_known).reduce((s, p) => s + partLineTotal(p), 0)),
    unknownPrice: live.filter((p) => !p.price_known).length,
  };
}
