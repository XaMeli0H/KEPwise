// src/lib/fleet-usage/plan.ts — «E laut Tourenplanung» по водителю НА ТОТ ДЕНЬ.
//
// Водитель — якорь (v0.19): машина следует за ним, туры живут на сотруднике.
// Раньше лист брал СЕГОДНЯШНЕЕ закрепление и приписывал его туры всему месяцу —
// водитель, пересевший 15-го на другую машину, «ездил» на новой и в начале месяца.
// Теперь для каждого дня:
//   1. водитель машины на этот день — по журналу закреплений
//      (`vehicle_assignments`, то же правило, что у аудита топлива —
//      `driverOfVehicleOnDay`); журнала у машины нет вовсе — сегодняшний
//      водитель, и лист говорит об этом примечанием;
//   2. E по плану, если в этот день по плану этот человек вёл какой-нибудь тур
//      (замена и FLEX учтены доской) ИЛИ его собственный тур кто-то вёл (водитель
//      в отпуске, тур поехал заменой — фургон тура всё равно в работе).
// Архивные туры входят: прошедшие дни доска отдаёт и по ним (`loadTourDays`).
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { cellKey } from "./grid";

export interface PlanVehicle {
  id: string;
  /** Сегодняшний закреплённый водитель — запасной ответ, когда журнала нет вовсе. */
  currentDriver: string | null;
  /** Журнал закреплений машины. */
  spans: readonly AssignmentSpan[];
  /** Дни в парке, по которым нужен ответ (рабочие, не позже сегодня, не раньше плана). */
  days: readonly string[];
}

export interface PlanTourDay {
  day: string;
  tourId: string;
  /** Кто вёл тур в этот день по доске; null — никто. */
  employeeId: string | null;
}

export interface PlanInput {
  vehicles: readonly PlanVehicle[];
  /** Границы суток в UTC `[from, to)` по дню — пояс фирмы считает вызывающий. */
  bounds: ReadonlyMap<string, { from: string; to: string }>;
  tourDays: readonly PlanTourDay[];
  /** Туры по нынешнему ответственному (водитель — якорь). */
  toursByHolder: ReadonlyMap<string, readonly string[]>;
}

export interface PlanResult {
  /** `${vehicleId}|${day}` — E по плану. */
  planned: Set<string>;
  /** Машины без журнала закреплений, у которых E по плану взят от сегодняшнего водителя. */
  fallbackVehicles: Set<string>;
}

export function vehiclePlanDays(input: PlanInput): PlanResult {
  const drove = new Set<string>(); // `${employeeId}|${day}` — человек вёл тур
  const driven = new Set<string>(); // `${tourId}|${day}` — тур кто-то вёл
  for (const td of input.tourDays) {
    if (!td.employeeId) continue;
    drove.add(cellKey(td.employeeId, td.day));
    driven.add(cellKey(td.tourId, td.day));
  }
  const planned = new Set<string>();
  const fallbackVehicles = new Set<string>();
  for (const v of input.vehicles) {
    const noHistory = v.spans.length === 0;
    for (const day of v.days) {
      const b = input.bounds.get(day);
      if (!b) continue;
      const driver = driverOfVehicleOnDay(v.spans, b.from, b.to, v.currentDriver);
      if (!driver) continue;
      const own = input.toursByHolder.get(driver) ?? [];
      if (drove.has(cellKey(driver, day)) || own.some((t) => driven.has(cellKey(t, day)))) {
        planned.add(cellKey(v.id, day));
        if (noHistory) fallbackVehicles.add(v.id);
      }
    }
  }
  return { planned, fallbackVehicles };
}
