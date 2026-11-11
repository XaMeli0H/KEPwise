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

import { pickVehicleDriverOnDay, type AssignmentSpan, type VehicleDriverPick } from "@/lib/fleet/driver-at";
import { dateIn } from "@/lib/i18n/datetime";
import { vehicleStatusesOnDay, type StatusEvent } from "@/lib/fleet/status-at";
import { absenceOn, placeable, type BoardEmployee, type BoardLeave } from "@/lib/tourenplanung/board";
import type { PlanContext, TourDay } from "@/lib/tourenplanung/period";
import type { DriverDay } from "./expected-km";
import { toNumOrNull } from "./recompute-diff";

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

export type PlanVehicle = { id: string; organizationId: string; status: string; assignedEmployeeId: string | null };

export type BuildDriverDaysInput = {
  vehicles: readonly PlanVehicle[];
  /** Журнал закреплений по машинам. */
  spans: Readonly<Record<string, readonly AssignmentSpan[]>>;
  /** День → [from, to) в UTC. */
  dayBounds: ReadonlyMap<string, { from: string; to: string }>;
  plan: PlanContext;
  tourNorms: ReadonlyMap<string, number | null>;
  extraKm: ReadonlyMap<string, number | null>;
  statusEvents: Readonly<Record<string, readonly StatusEvent[]>>;
  /** Локация (организация) → `flex_km_norm`. */
  flexNorms: ReadonlyMap<string, number | null>;
  workdaysOf: (vehicleId: string) => readonly string[] | undefined;
  holidaysOf: (vehicleId: string) => ReadonlyMap<string, string>;
  tz: string;
};

const byText = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Дни плана ВСЕХ машин: машина → строки для `expectedKm`. Сначала тур-дни
 * (машине, на которой их вели), затем дни по норме для курьера без тура.
 * У каждой машины есть ключ, пусть с пустым массивом. Строки идут по дням;
 * порядок входных массивов и карт на результат не влияет.
 */
export function buildDriverDays(p: BuildDriverDaysInput): Record<string, DriverDay[]> {
  // Кто на какой машине в день — считаем один раз на день, не на каждый тур-день.
  const picksByDay = new Map<string, Map<string, VehicleDriverPick | null>>();
  const picks = (day: string): Map<string, VehicleDriverPick | null> => {
    const cached = picksByDay.get(day);
    if (cached) return cached;
    const bounds = p.dayBounds.get(day);
    const m = new Map<string, VehicleDriverPick | null>();
    if (bounds) {
      for (const v of p.vehicles) m.set(v.id, pickVehicleDriverOnDay(p.spans[v.id] ?? [], bounds.from, bounds.to, v.assignedEmployeeId));
    }
    picksByDay.set(day, m);
    return m;
  };
  const reverseByDay = new Map<string, Map<string, string>>();
  const vehicleOf = (day: string, employeeId: string): string | null => {
    let rev = reverseByDay.get(day);
    if (!rev) {
      rev = vehicleOfDriver(picks(day));
      reverseByDay.set(day, rev);
    }
    return rev.get(employeeId) ?? null;
  };

  const attributed = attributeTourDays(p.plan.days, vehicleOf);
  const employees = new Map(p.plan.employees.map((e) => [e.id, e]));
  const marks = new Set(p.plan.marks.map((m) => `${m.employeeId}|${m.day}`));

  const out: Record<string, DriverDay[]> = {};
  for (const v of [...p.vehicles].sort((a, b) => byText(a.id, b.id))) {
    // Порядок строк не должен зависеть от порядка входа: день, тур, водитель.
    const tourRows = [...(attributed.get(v.id) ?? [])].sort(
      (a, b) => byText(a.day, b.day) || byText(a.tourId, b.tourId) || byText(a.employeeId, b.employeeId),
    );
    const workdays = p.workdaysOf(v.id) ?? [];
    const flex = flexDaysForVehicle({
      norm: p.flexNorms.get(v.organizationId) ?? null,
      workdays: [...workdays].sort(byText),
      holidays: p.holidaysOf(v.id),
      tourDays: new Set(tourRows.map((r) => r.day)),
      picks: new Map(workdays.map((day) => [day, picks(day).get(v.id) ?? null] as const)),
      isMainVehicle: (day, employeeId) => vehicleOf(day, employeeId) === v.id,
      employees,
      absences: p.plan.absences,
      marks,
      offRoad: offRoadDays(p.statusEvents[v.id] ?? [], workdays, (at) => dateIn(at, p.tz), v.status),
      tz: p.tz,
    });
    // Строки нормы и тура не делят день (`tourDays`), так что сортировка по дню однозначна.
    out[v.id] = [...tourDriverDays(tourRows, p.tourNorms, p.extraKm), ...flex].sort((a, b) => byText(a.day, b.day));
  }
  return out;
}

/** Нормы `tour_settings.flex_km_norm` по локациям. Сбой чтения — пустая карта: норма молчит, остальное считается. */
export function flexNormMap(res: {
  data: { organization_id: string; flex_km_norm: number | string | null }[] | null;
  error: { message: string } | null;
}): Map<string, number | null> {
  const out = new Map<string, number | null>();
  if (res.error || !res.data) return out;
  for (const r of res.data) out.set(r.organization_id, toNumOrNull(r.flex_km_norm));
  return out;
}
