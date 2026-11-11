// src/lib/fuel-audit/groups.ts — группы сравнения машин и их границы, § 5.5 спека.
//
// «Расход выше группы» — обвинение, которое человек обязан иметь возможность
// проверить: выше ЧЕГО именно. Поэтому группа собирается по признакам, которые
// он видит в карточке машины и в плане: марка и модель (в принятом виде, иначе
// «MB Sprinter» и «Mercedes-Benz Sprinter» окажутся разными группами), тип
// машины и локация — у нас депо это отдельная организация (решение 46). Тип
// маршрута водителя в ключ больше не входит (15.10): поле «через депо / сразу
// домой» убрано, разницу пробега несёт «Sammelpunkt → Depot → Sammelpunkt» в
// норме километров, а не группа. Продукт входит в ключ, потому что
// каждый продукт в этом движке считается отдельно (решение 1): дизель в одной
// группе с электро — это не сравнение, а бессмыслица.
//
// Нет марки, типа или локации — группы НЕТ (`null`), и правило молчит. Соблазн
// «сгруппировать остальных вместе» здесь стоит дорого: в одну кучу попали бы
// седан курьера и семитонник, и половина парка получила бы находку из-за
// незаполненной карточки.
import { normalizeMakeModel } from "@/lib/fleet/make-normalize";
import { median, outlierBound } from "@/lib/stats/quantiles";
import type { FuelProduct } from "@/types/database";

/** Признаки машины, по которым собирается группа. */
export type GroupVehicle = {
  id: string;
  make: string | null;
  model: string | null;
  vehicleType: string | null;
  /** Организация машины — локация группы (решение 46). */
  locationId: string | null;
};

/** Множитель запасной границы: тот же период прошлого года плюс пятая часть (решение 53). */
export const LAST_YEAR_FACTOR = 1.2;

/**
 * Ключ группы или `null`, если признаков не хватает. Регистр и написание марки
 * снимаются `normalizeMakeModel` — той же функцией, что правит карточку, импорт
 * и справочник марок, чтобы группа на экране совпадала с группой в расчёте.
 */
export function groupKeyOf(v: GroupVehicle, product: FuelProduct): string | null {
  const { make, model } = normalizeMakeModel(v.make, v.model);
  if (!make.trim() || !v.vehicleType || !v.locationId) return null;
  return [
    product,
    make.trim().toLowerCase(),
    model.trim().toLowerCase(),
    v.vehicleType,
    v.locationId,
  ].join("|");
}

/**
 * Ключ группы без локации: «продукт|марка|модель|тип» — одна группа на всю компанию. Нужен итогу
 * месяца, который считается по всей компании. Локация — последняя часть ключа `groupKeyOf`
 * (id организации, без «|»), поэтому отрезается по последнему разделителю.
 */
export function companyGroupKey(key: string): string {
  const cut = key.lastIndexOf("|");
  return cut < 0 ? key : key.slice(0, cut);
}

export type GroupMember = { vehicleId: string; key: string; consumption: number };

export type GroupStat = {
  key: string;
  /** Машин в выборке — по нему сверяется `group_min_size`. */
  size: number;
  median: number | null;
  /** Q3 + 1,5·IQR; сравнение СТРОГОЕ (см. `outlierBound`). `null` — меньше двух машин. */
  bound: number | null;
  /** Расходы выборки: экран «Аналитики» показывает, из кого группа состоит. */
  consumptions: number[];
};

/**
 * Выборки по ключам групп. Машина с находкой P в список не попадает — это
 * забота вызывающего: мусор в одометре даёт расход, который сдвинет границу
 * всей группе (§ 5.5). Машина с оценочным расходом, наоборот, участвует:
 * оценка по пропорции дней — это по-прежнему её расход.
 */
export function buildGroups(members: readonly GroupMember[]): Map<string, GroupStat> {
  const byKey = new Map<string, number[]>();
  for (const m of members) {
    const list = byKey.get(m.key) ?? [];
    list.push(m.consumption);
    byKey.set(m.key, list);
  }
  const out = new Map<string, GroupStat>();
  for (const [key, consumptions] of byKey) {
    out.set(key, {
      key,
      size: consumptions.length,
      median: median(consumptions),
      bound: outlierBound(consumptions),
      consumptions: [...consumptions].sort((a, b) => a - b),
    });
  }
  return out;
}

/**
 * Эффективный водитель периода — тот, кто вёл машину больше дней (§ 5.5): им
 * подписывают машину на экранах топлива. Ничья решается по идентификатору, иначе
 * два прогона на одних данных подписали бы машину разными людьми.
 */
export function effectiveDriverId(days: readonly { employeeId: string | null }[]): string | null {
  const counts = new Map<string, number>();
  for (const d of days) {
    if (!d.employeeId) continue;
    counts.set(d.employeeId, (counts.get(d.employeeId) ?? 0) + 1);
  }
  let best: { id: string; days: number } | null = null;
  for (const [id, n] of counts) {
    if (!best || n > best.days || (n === best.days && id.localeCompare(best.id) < 0)) best = { id, days: n };
  }
  return best?.id ?? null;
}

/**
 * Запасная граница, когда группа не набралась: тот же период ПРОШЛОГО ГОДА с
 * запасом (решение 53). Не прошлые периоды этого года — осенью расход растёт
 * законно, и сравнение с августом пометило бы зимой весь парк разом.
 * Прошлого года нет — `null`, и правило молчит вслух (блок «почему сравнивать
 * не с чем»), а не выдумывает границу.
 */
export function lastYearBound(consumption: number | null | undefined): number | null {
  return typeof consumption === "number" && Number.isFinite(consumption) && consumption > 0
    ? consumption * LAST_YEAR_FACTOR
    : null;
}
