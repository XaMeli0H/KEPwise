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
import { vehicleStatusesOnDay, type StatusEvent } from "@/lib/fleet/status-at";
import { absenceOn, placeable, type BoardEmployee, type BoardLeave } from "@/lib/tourenplanung/board";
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

/**
 * Дни, в которые машина хоть в какой-то момент в ремонте или выведена из работы
 * (`in_maintenance` / `out_of_service`): по такой машине норму не начисляем.
 */
export function offRoadDays(
  events: readonly StatusEvent[],
  days: readonly string[],
  dayOf: (createdAt: string) => string,
  fallback: string,
): Set<string> {
  const copy = [...events]; // vehicleStatusesOnDay принимает изменяемый массив
  const out = new Set<string>();
  for (const day of days) {
    const statuses = vehicleStatusesOnDay(copy, day, dayOf, fallback);
    if (statuses.has("in_maintenance") || statuses.has("out_of_service")) out.add(day);
  }
  return out;
}

export type FlexDayInput = {
  /** `flex_km_norm` локации машины. */
  norm: number | null;
  /** `planDays` локации машины в окне. */
  workdays: readonly string[];
  /** Праздники земли локации машины. */
  holidays: ReadonlyMap<string, string>;
  /** Дни, где машине приписан тур. */
  tourDays: ReadonlySet<string>;
  /** День → кто на машине. */
  picks: ReadonlyMap<string, VehicleDriverPick | null>;
  /** Машина человека в этот день — именно эта. */
  isMainVehicle: (day: string, employeeId: string) => boolean;
  employees: ReadonlyMap<string, BoardEmployee>;
  absences: readonly BoardLeave[];
  /** `${employeeId}|${day}` — Frei и «в другом месте» в листе курьеров. */
  marks: ReadonlySet<string>;
  offRoad: ReadonlySet<string>;
  tz: string | null;
};

/**
 * Дни по норме для курьера без тура (спек § 2). Норма начисляется ТОЛЬКО когда
 * выполнены все условия: завышенный план прячет настоящий перепробег.
 *  1) норма локации задана;
 *  2) день рабочий для локации машины и не праздник;
 *  3) на машине в этот день нет приписанного тура;
 *  4) водитель дня назван отрезком журнала с ИЗВЕСТНЫМ началом — не запасным
 *     «нынешним водителем» и не отрезком «с начала времён»;
 *  5) он водитель, принят и не уволен к этому дню (`placeable`);
 *  6) у него нет отпуска и больничного;
 *  7) в листе курьеров нет отметки Frei / «в другом месте»;
 *  8) машина не в ремонте и не выведена из работы ни в какой момент дня;
 *  9) это его машина в этот день (решение плана 9: один человек — одна машина).
 * Признак `is_flex` не участвует. Строки идут в порядке `workdays`.
 */
export function flexDaysForVehicle(p: FlexDayInput): DriverDay[] {
  if (p.norm === null) return [];
  const absences = [...p.absences]; // absenceOn принимает изменяемый массив
  const out: DriverDay[] = [];
  for (const day of p.workdays) {
    if (p.holidays.has(day) || p.tourDays.has(day) || p.offRoad.has(day)) continue;
    const pick = p.picks.get(day);
    if (!pick || !pick.startKnown || pick.fromFallback) continue;
    const employee = p.employees.get(pick.employeeId);
    if (!employee || !placeable(employee, day, p.tz)) continue;
    if (absenceOn(absences, pick.employeeId, day)) continue;
    if (p.marks.has(`${pick.employeeId}|${day}`)) continue;
    if (!p.isMainVehicle(day, pick.employeeId)) continue;
    out.push({ day, employeeId: pick.employeeId, tourKmNorm: p.norm, extraKm: 0, flex: true });
  }
  return out;
}
