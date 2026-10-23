// src/lib/fuel-audit/vehicle-drivers.ts — ответственный водитель машины за период.
//
// Чистая часть: по закреплениям машины (vehicle_assignments) — кто был за ней большую часть
// дней периода. То же правило, что у групп расхода (`effectiveDriverId`, решение 57), — одно
// на все экраны топлива: аналитика, находки, рейтинг, учёт по машинам.
//
// Зачем на экранах (решение владельца 07.10, с 23.10 — везде): номер машины по программе человеку
// ничего не говорит, госномер говорит, кто ездил — говорит больше всего. Подпись машины в
// топливе — «госномер · водитель периода»; закреплённого нет — один госномер.
import { dateIn } from "@/lib/i18n/datetime";
import { effectiveDriverId } from "./groups";
import { addDays, type Period } from "./period";

export type DriverAssignment = {
  employee_id: string;
  vehicle_id: string;
  assigned_at: string;
  released_at: string | null;
  start_known: boolean;
};

/** Дни периода включительно. */
export function periodDays(period: Pick<Period, "from" | "to">): string[] {
  const days: string[] = [];
  for (let day = period.from; day <= period.to; day = addDays(day, 1)) days.push(day);
  return days;
}

/**
 * Водитель периода по каждой машине: закреплённый большую часть дней, при равенстве — по id
 * (ответ не зависит от порядка строк). Дни закрепления — календарь организации (`tz`);
 * `start_known = false` — закрепление «с начала времён» (чистка 150), его дату началом не считаем.
 */
export function periodDrivers(
  assignments: readonly DriverAssignment[],
  vehicleIds: readonly string[],
  period: Pick<Period, "from" | "to">,
  tz: string,
): Map<string, string | null> {
  const byVehicle = new Map<string, { employeeId: string; from: string | null; to: string | null }[]>();
  for (const a of assignments) {
    const list = byVehicle.get(a.vehicle_id) ?? [];
    list.push({
      employeeId: a.employee_id,
      from: a.start_known ? dateIn(a.assigned_at, tz) : null,
      to: a.released_at ? dateIn(a.released_at, tz) : null,
    });
    byVehicle.set(a.vehicle_id, list);
  }
  // Позднее закрепление раньше: в день передачи машина уже за новым водителем.
  for (const list of byVehicle.values()) list.sort((x, y) => (y.from ?? "").localeCompare(x.from ?? ""));
  const days = periodDays(period);
  const out = new Map<string, string | null>();
  for (const id of vehicleIds) {
    const mine = byVehicle.get(id) ?? [];
    out.set(
      id,
      effectiveDriverId(
        days.map((day) => ({
          employeeId: mine.find((a) => (!a.from || a.from <= day) && (!a.to || a.to >= day))?.employeeId ?? null,
        })),
      ),
    );
  }
  return out;
}
