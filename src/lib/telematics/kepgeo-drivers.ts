// Отчёты KEPgeo: кто сколько проехал (владелец 05.10).
//
// Водитель — тот, кто отвечал за машину в момент поездки: передачи и закрепления
// из журнала `vehicle_assignments`, то же правило, что у аудита топлива и обходов
// (`driverOfVehicleOnDay`). Раньше отчёт подписывал ВСЕ дни нынешним водителем:
// KW BL 21 на 30.09 значился за Victorin, хотя до 05.10 ездил Gheorghe Grecu.
//
// День с передачей не отдаётся «позднему» целиком, а делится по моменту передачи
// (владелец: «один проехал 20 км, второй 70 — разбиваем»). Здесь — только отрезки
// дня; километры отрезков спрашивает у провайдера действие (`/v1/summary` с
// границами по времени), потому что суточная сводка дня внутрь не заглядывает.
import { driverOfVehicleOnDay, type AssignmentSpan } from "@/lib/fleet/driver-at";
import { FUEL_MIN_KM, type DailyRow } from "./kepgeo-daily";

/** Отрезок суток с одним ответственным; `employeeId` null — в программе никто не закреплён. */
export type DaySegment = { from: string; to: string; employeeId: string | null };

/**
 * Отрезки суток `[dayFrom, dayTo)` по журналу закреплений. Границы — моменты
 * передач внутри суток; на каждом элементарном отрезке водитель выбирается общим
 * правилом `driverOfVehicleOnDay` (оно же решает наложения), соседние отрезки с
 * одним человеком склеиваются. Журнала у машины нет вовсе — сутки целиком за
 * `fallback` (нынешний водитель), как у остальных экранов.
 */
export function daySegments(
  spans: readonly AssignmentSpan[],
  dayFrom: string,
  dayTo: string,
  fallback: string | null,
): DaySegment[] {
  if (spans.length === 0) return [{ from: dayFrom, to: dayTo, employeeId: fallback }];
  const from = Date.parse(dayFrom);
  const to = Date.parse(dayTo);
  const cuts = new Set<number>([from, to]);
  for (const s of spans) {
    if (s.startKnown) {
      const a = Date.parse(s.assignedAt);
      if (a > from && a < to) cuts.add(a);
    }
    if (s.releasedAt !== null) {
      const r = Date.parse(s.releasedAt);
      if (r > from && r < to) cuts.add(r);
    }
  }
  const points = [...cuts].sort((a, b) => a - b);
  const out: DaySegment[] = [];
  for (let i = 0; i + 1 < points.length; i++) {
    const a = new Date(points[i]).toISOString();
    const b = new Date(points[i + 1]).toISOString();
    const employeeId = driverOfVehicleOnDay(spans, a, b, null);
    const last = out[out.length - 1];
    if (last && last.employeeId === employeeId) last.to = b;
    else out.push({ from: a, to: b, employeeId });
  }
  // Сутки отдаём ровно своими границами, а не пересобранными из Date: строка пояса
  // в `dayFrom`/`dayTo` может быть не в UTC-записи, а сравнивают их дальше как есть.
  out[0].from = dayFrom;
  out[out.length - 1].to = dayTo;
  return out;
}

/** Строка отчёта: день машины или его часть с одним водителем. */
export interface DriverDayRow extends DailyRow {
  /** Кто отвечал за машину; null — никто не закреплён (или машины нет в автопарке). */
  driverId: string | null;
  /** День поделён по моменту передачи: строка — часть дня. */
  split: boolean;
}

export interface DriverTotals {
  /** null — «Водитель не указан». */
  driverId: string | null;
  km: number;
  liters: number | null;
  per100: number | null;
  /** Дней с пробегом, где литры известны / неизвестны (по дням, не по частям дня). */
  knownDays: number;
  unknownDays: number;
  /** Машины водителя: строки по порядку дней. */
  vehicles: { vehicleId: string; km: number; liters: number | null; per100: number | null; rows: DriverDayRow[] }[];
}

function per100(rows: readonly DailyRow[]): number | null {
  let km = 0;
  let l = 0;
  for (const r of rows) {
    if (r.liters === null || r.distanceKm <= 0) continue;
    km += r.distanceKm;
    l += r.liters;
  }
  return km >= FUEL_MIN_KM ? (l / km) * 100 : null;
}

/** Литры набора строк: та же логика «нет данных», что у итогов по машинам. */
function sumLiters(rows: readonly DailyRow[]): number | null {
  const moved = rows.filter((d) => d.distanceKm > 0);
  if (moved.length > 0 && moved.every((d) => d.liters === null)) return null;
  return rows.reduce((s, d) => s + (d.liters ?? 0), 0);
}

function dayCounts(rows: readonly DailyRow[]): { knownDays: number; unknownDays: number } {
  const known = new Set<string>();
  const unknown = new Set<string>();
  for (const r of rows) {
    if (r.distanceKm <= 0) continue;
    const key = `${r.vehicleId}|${r.day}`;
    if (r.liters === null) unknown.add(key);
    else known.add(key);
  }
  for (const k of unknown) known.delete(k);
  return { knownDays: known.size, unknownDays: unknown.size };
}

/**
 * Итоги по водителям — больше км сверху, «не указан» последним. Группа — по
 * сотруднику (id), а не по имени: однофамильцы и стёртые по ст. 17 («Gelöschte
 * Person») иначе слились бы в одну строку.
 */
export function driverTotals(rows: readonly DriverDayRow[]): DriverTotals[] {
  const by = new Map<string | null, DriverDayRow[]>();
  for (const r of rows) {
    const list = by.get(r.driverId);
    if (list) list.push(r);
    else by.set(r.driverId, [r]);
  }
  const out: DriverTotals[] = [];
  for (const [driverId, list] of by) {
    const byVehicle = new Map<string, DriverDayRow[]>();
    for (const r of list) {
      const v = byVehicle.get(r.vehicleId);
      if (v) v.push(r);
      else byVehicle.set(r.vehicleId, [r]);
    }
    out.push({
      driverId,
      km: list.reduce((s, r) => s + r.distanceKm, 0),
      liters: sumLiters(list),
      per100: per100(list),
      ...dayCounts(list),
      vehicles: [...byVehicle.entries()]
        .map(([vehicleId, vr]) => ({
          vehicleId,
          km: vr.reduce((s, r) => s + r.distanceKm, 0),
          liters: sumLiters(vr),
          per100: per100(vr),
          rows: [...vr].sort((a, b) => a.day.localeCompare(b.day)),
        }))
        .sort((a, b) => b.km - a.km || a.vehicleId.localeCompare(b.vehicleId)),
    });
  }
  return out.sort((a, b) => {
    if (a.driverId === null) return 1;
    if (b.driverId === null) return -1;
    return b.km - a.km || a.driverId.localeCompare(b.driverId);
  });
}

/** Подытоги машины по водителям за период — для шапки машины. */
export function vehicleDriverSplit(rows: readonly DriverDayRow[]): { driverId: string | null; km: number }[] {
  const by = new Map<string | null, number>();
  for (const r of rows) by.set(r.driverId, (by.get(r.driverId) ?? 0) + r.distanceKm);
  return [...by.entries()]
    .map(([driverId, km]) => ({ driverId, km }))
    .sort((a, b) => (a.driverId === null ? 1 : b.driverId === null ? -1 : b.km - a.km));
}

/**
 * Поиск сверху по строкам, а не по машинам: «Grecu» оставляет только его дни (и его
 * части дней), иначе итог «Весь парк» и CSV считали бы дни сменщика на той же
 * машине (прогулка 05.10, находка 4). Номер машины оставляет её строки целиком.
 */
export function filterDriverRows(
  rows: readonly DriverDayRow[],
  q: string,
  plateOf: (vehicleId: string) => string,
  nameOf: (driverId: string | null) => string,
): DriverDayRow[] {
  const norm = (s: string) => s.toLocaleLowerCase().replace(/[\s-]+/g, "");
  const n = norm(q);
  if (!n) return [...rows];
  return rows.filter((r) => norm(plateOf(r.vehicleId)).includes(n) || (r.driverId !== null && norm(nameOf(r.driverId)).includes(n)));
}
