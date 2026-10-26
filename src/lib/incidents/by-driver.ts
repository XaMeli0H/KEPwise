// src/lib/incidents/by-driver.ts — «кто копит штрафы» за период.
//
// Период задаётся календарными датами в поясе фирмы, а момент нарушения хранится
// как timestamptz: нарушение в 23:50 по Берлину обязано попасть в берлинский день,
// а не в UTC-завтра (спек § 7). День момента берём тем же `todayIn`, что и «сегодня»
// — функция принимает произвольный момент вторым аргументом, и второго правила
// перевода момента в день в продукте быть не должно.
//
// Ошибочные штрафы (voided_at) исключаются: они остаются в истории, но расходом
// фирмы и «счётом» водителя не являются (спек § 4.1, находка A6).
import { todayIn } from "@/lib/i18n/datetime";
import { normRef } from "@/lib/import/duplicates";

/**
 * Вид нарушения и происхождение водителя. Общий реестр типов штрафа
 * (`src/types/database.ts`) приезжает вместе с ключом модуля; до тех пор
 * объявления живут здесь — значения те же, при слиянии остаётся импорт.
 */
type FineKind = "speed" | "parking" | "phone" | "distance" | "red_light" | "other";
type FineDriverSource = "plan" | "assignment" | "current" | "manual";

export interface FineForStats {
  driver_id: string | null;
  driver_source: FineDriverSource | null;
  driver_unresolved: boolean;
  /** Водитель текстом письма, когда сотрудник не привязан. */
  driver_name: string;
  occurred_at: string;
  kind: FineKind;
  secondary_kind: FineKind | null;
  amount: number | null;
  charged_to_driver: boolean;
  charged_amount: number | null;
  voided_at: string | null;
}

export interface DriverFineStats {
  /** `null` — строки без названного водителя, одной группой. */
  driverId: string | null;
  /** Первое встреченное написание текстового водителя; null у привязанных и у безымянной группы. */
  driverName: string | null;
  count: number;
  amount: number;
  chargedAmount: number;
  byKind: Record<FineKind, number>;
  /**
   * Сколько строк подставлено нынешним водителем (`source = current`): истории
   * закреплений на тот момент не было, и такая строка слабее остальных. Экран
   * показывает это числом, а не прячет — иначе «пять штрафов» читается как факт.
   */
  currentSourceCount: number;
}

const EMPTY_KINDS = (): Record<FineKind, number> => ({
  speed: 0,
  parking: 0,
  phone: 0,
  distance: 0,
  red_light: 0,
  other: 0,
});

export function fineStatsByDriver(
  fines: readonly FineForStats[],
  from: string,
  to: string,
  tz: string,
): DriverFineStats[] {
  const by = new Map<string, DriverFineStats>();
  for (const f of fines) {
    if (f.voided_at) continue;
    const day = todayIn(tz, new Date(f.occurred_at));
    if (day < from || day > to) continue;
    // Пустой ключ — общая группа «водитель не назван»: и «не установлен, платит
    // фирма», и ещё не разобранные письма. Строка с суммой есть, спросить не с кого.
    // Текстовый водитель из импорта группируется по нормализованному имени:
    // «Deutzer R.» и «deutzer r.» — один человек.
    // «Не установлен, платит фирма»: driver_name там — название фирмы, не водитель.
    const name = f.driver_unresolved ? "" : f.driver_name.trim();
    const key = f.driver_id ?? (name ? normRef(name) : "");
    let row = by.get(key);
    if (!row) {
      row = {
        driverId: f.driver_id,
        driverName: !f.driver_id && name ? name : null,
        count: 0,
        amount: 0,
        chargedAmount: 0,
        byKind: EMPTY_KINDS(),
        currentSourceCount: 0,
      };
      by.set(key, row);
    }
    row.count++;
    row.amount += f.amount ?? 0;
    if (f.charged_to_driver) row.chargedAmount += f.charged_amount ?? 0;
    row.byKind[f.kind]++;
    if (f.secondary_kind) row.byKind[f.secondary_kind]++;
    if (f.driver_source === "current") row.currentSourceCount++;
  }
  // Сумма вниз, при равенстве — число штрафов, при равенстве — идентификатор:
  // без последнего два захода на один список давали бы разный порядок.
  return [...by.values()].sort(
    (a, b) =>
      b.amount - a.amount ||
      b.count - a.count ||
      (a.driverId ?? a.driverName ?? "").localeCompare(b.driverId ?? b.driverName ?? ""),
  );
}
