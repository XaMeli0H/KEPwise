// Чистая приписка тур-дня ОДНОЙ машине (спек § 1: подмена и курьер без тура).
//
// Раньше план машины был «туры её закреплённого водителя». Так терялся день,
// когда на машине штатного ехал подменный, и машина курьера без своего тура.
// Правило владельца: тур-день принадлежит машине, на которой его реально вели:
//   1) машина того, кто вёл тур в этот день;
//   2) нет машины — машина штатного водителя тура, если он в этот день работает
//      в локации (`stammId` не null) и это другой человек;
//   3) иначе — никому.
// Один тур-день не считается за две машины.
//
// Машину тура НЕ берём у доски планирования: `vehicle_id` ячейки — нынешнее
// закрепление, а не то, что было в тот день. Третьего запасного выхода
// `vehicles.tour_id` тоже нет: у него нет истории, прошлый месяц считался бы по
// сегодняшней картине. Здесь нет ввода-вывода: данные приносит вызывающий.

import type { VehicleDriverPick } from "@/lib/fleet/driver-at";
import type { TourDay } from "@/lib/tourenplanung/period";
import type { DriverDay } from "./expected-km";

/** Тур-день, приписанный машине: кто его вёл. */
export type AttributedTourDay = { day: string; tourId: string; employeeId: string };

/**
 * Машина → кто на ней в день; ответ: человек → его машина в этот день.
 * Назван у двух машин — выигрывает позднее начало закрепления (`rank`), при
 * равенстве — меньший id машины: порядок входа не должен менять результат.
 */
export function vehicleOfDriver(picks: ReadonlyMap<string, VehicleDriverPick | null>): Map<string, string> {
  const best = new Map<string, { vehicleId: string; rank: number }>();
  for (const [vehicleId, pick] of picks) {
    if (!pick) continue;
    const cur = best.get(pick.employeeId);
    if (!cur || pick.rank > cur.rank || (pick.rank === cur.rank && vehicleId < cur.vehicleId)) {
      best.set(pick.employeeId, { vehicleId, rank: pick.rank });
    }
  }
  const out = new Map<string, string>();
  for (const [employeeId, v] of best) out.set(employeeId, v.vehicleId);
  return out;
}

/** Тур-дни по машинам. `vehicleOf(day, employeeId)` — машина человека в этот день или null. */
export function attributeTourDays(
  tourDays: readonly Pick<TourDay, "day" | "tourId" | "employeeId" | "stammId">[],
  vehicleOf: (day: string, employeeId: string) => string | null,
): Map<string, AttributedTourDay[]> {
  const out = new Map<string, AttributedTourDay[]>();
  for (const d of tourDays) {
    if (d.employeeId === null) continue;
    const vehicleId =
      vehicleOf(d.day, d.employeeId) ??
      (d.stammId && d.stammId !== d.employeeId ? vehicleOf(d.day, d.stammId) : null);
    if (!vehicleId) continue;
    const list = out.get(vehicleId) ?? [];
    list.push({ day: d.day, tourId: d.tourId, employeeId: d.employeeId });
    out.set(vehicleId, list);
  }
  return out;
}

/** Приписанные тур-дни → дни плана для `expectedKm`: строка на тур-день, поля `flex` нет. */
export function tourDriverDays(
  rows: readonly AttributedTourDay[],
  tourNorms: ReadonlyMap<string, number | null>,
  extraKm: ReadonlyMap<string, number | null>,
): DriverDay[] {
  return rows.map((r) => ({
    day: r.day,
    employeeId: r.employeeId,
    tourKmNorm: tourNorms.get(r.tourId) ?? null,
    extraKm: extraKm.get(r.employeeId) ?? null,
  }));
}
