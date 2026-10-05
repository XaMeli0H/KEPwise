// src/lib/telematics/kepgeo-daily.ts — отчёты KEPgeo «по дням» (владелец 30.09,
// вариант C): сколько в какой день ушло топлива и сколько км проехала машина.
// Чистая логика: периоды, разбор ответа, итоги, поиск, CSV.
//
// Главное правило — «нет данных» не равно нулю. Traccar считает литры за
// отрезок разницей счётчика `fuelUsed` первой и последней точки; счётчик
// копируется в точки только с 28.09 вечера, а без него Traccar берёт разницу
// уровня бака или отдаёт 0. Машина, проехавшая десятки км, не тратит 0 л —
// такой день честно «нет данных» (баг владельца 30.09: у «Этого месяца» 0,0 л,
// потому что период начинался до счётчика). 0 л при 0 км — настоящий простой.
import { formatDate } from "@/lib/i18n/datetime";

/** День с пробегом не меньше этого и литрами ≤ 0 — литров не знаем. */
export const FUEL_MIN_KM = 5;
/** Предел посуточной сводки провайдера. */
export const DAILY_MAX_DAYS = 92;

export type ReportPeriod = "day" | "week" | "month" | "custom";
export const REPORT_PERIODS: readonly ReportPeriod[] = ["day", "week", "month", "custom"];

const DAY_MS = 86_400_000;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function utcDay(date: string): number | null {
  if (!DATE_RE.test(date)) return null;
  const [y, m, d] = date.split("-").map(Number);
  const t = Date.UTC(y, m - 1, d);
  const back = new Date(t);
  if (back.getUTCFullYear() !== y || back.getUTCMonth() !== m - 1 || back.getUTCDate() !== d) return null;
  return t;
}
const iso = (t: number) => new Date(t).toISOString().slice(0, 10);

/** ISO-день недели 1 (пн) … 7 (вс) для даты YYYY-MM-DD. */
export function isoWeekday(date: string): number {
  const t = utcDay(date) ?? 0;
  return ((new Date(t).getUTCDay() + 6) % 7) + 1;
}

/**
 * Период вокруг `anchor` по календарю фирмы: день; неделя пн–вс; месяц целиком.
 * Конец не позже `today` — будущие дни не спрашиваем.
 */
export function periodRange(period: Exclude<ReportPeriod, "custom">, anchor: string, today: string): { since: string; until: string } {
  const a = utcDay(anchor) ?? utcDay(today) ?? 0;
  let since = a;
  let until = a;
  if (period === "week") {
    since = a - (isoWeekday(iso(a)) - 1) * DAY_MS;
    until = since + 6 * DAY_MS;
  } else if (period === "month") {
    const d = new Date(a);
    since = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), 1);
    until = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0);
  }
  const t = utcDay(today) ?? until;
  return { since: iso(since), until: iso(Math.min(until, t)) };
}

/** Соседний период «‹ ›»: якорь сдвигается на день / неделю / месяц. Вперёд — не дальше сегодня. */
export function shiftAnchor(period: Exclude<ReportPeriod, "custom">, anchor: string, dir: -1 | 1, today: string): string {
  const a = utcDay(anchor) ?? 0;
  let next: number;
  if (period === "day") next = a + dir * DAY_MS;
  else if (period === "week") next = a + dir * 7 * DAY_MS;
  else {
    const d = new Date(a);
    next = Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + dir, 1);
  }
  const t = utcDay(today) ?? next;
  return iso(Math.min(next, t));
}

/** Можно ли шагнуть вперёд: следующий период начинается не позже сегодня. */
export function canGoForward(period: Exclude<ReportPeriod, "custom">, anchor: string, today: string): boolean {
  return periodRange(period, anchor, today).until < today;
}

/** Длина периода в днях или null — даты кривые/перевёрнуты. */
export function periodDays(since: string, until: string): number | null {
  const a = utcDay(since);
  const b = utcDay(until);
  if (a === null || b === null || a > b) return null;
  return Math.round((b - a) / DAY_MS) + 1;
}

export interface DailyRow {
  vehicleId: string;
  day: string;
  distanceKm: number;
  /** Литры за день; `null` — не знаем (счётчика ещё не было или ответ противоречив). */
  liters: number | null;
}

/** Литры дня: отрицательное (заправка) и «0 л на десятках км» — «нет данных». */
export function knownLiters(distanceKm: number, spent: number | null): number | null {
  if (spent === null || !Number.isFinite(spent) || spent < 0) return null;
  if (spent === 0 && distanceKm >= FUEL_MIN_KM) return null;
  return spent;
}

/** `GET /v1/summary/daily` → строки. Машина и день могут прийти дважды (порции) — складываем. */
export function parseDaily(body: unknown): { rows: DailyRow[]; clamped: Record<string, string> } {
  const o = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const by = new Map<string, { vehicleId: string; day: string; km: number; spent: number | null }>();
  for (const raw of Array.isArray(o.days) ? o.days : []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.vehicleId !== "string" || !r.vehicleId || typeof r.day !== "string" || !DATE_RE.test(r.day)) continue;
    const km = typeof r.distanceKm === "number" && Number.isFinite(r.distanceKm) ? r.distanceKm : 0;
    const spent = typeof r.spentFuelLiters === "number" && Number.isFinite(r.spentFuelLiters) ? r.spentFuelLiters : null;
    const key = `${r.vehicleId}|${r.day}`;
    const cur = by.get(key);
    if (!cur) by.set(key, { vehicleId: r.vehicleId, day: r.day, km, spent });
    else {
      cur.km += km;
      cur.spent = cur.spent === null || spent === null ? null : cur.spent + spent;
    }
  }
  const rows = [...by.values()].map((v) => ({ vehicleId: v.vehicleId, day: v.day, distanceKm: v.km, liters: knownLiters(v.km, v.spent) }));
  rows.sort((a, b) => a.vehicleId.localeCompare(b.vehicleId) || a.day.localeCompare(b.day));
  const clamped: Record<string, string> = {};
  if (o.clamped && typeof o.clamped === "object") {
    for (const [k, v] of Object.entries(o.clamped as Record<string, unknown>)) if (typeof v === "string") clamped[k] = v;
  }
  return { rows, clamped };
}

export interface VehicleTotals {
  vehicleId: string;
  km: number;
  /**
   * Сумма известных литров; `null` — ни за один день с пробегом литры не
   * известны (QA 30.09: «0,0 л» у периода без счётчика врало нулём).
   */
  liters: number | null;
  /** Дней с пробегом, где литры известны. */
  knownDays: number;
  /** Дней с пробегом, где литры неизвестны: итог литров неполный. */
  unknownDays: number;
  /** л/100 км только по дням, где известны и км (> 0), и литры; `null` — не из чего считать. */
  per100: number | null;
  days: DailyRow[];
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

/**
 * Литры набора дней: сумма известных; `null`, если среди дней с пробегом нет ни
 * одного с известными литрами. Дни простоя (0 км) литров не добавляют и «знания»
 * не дают — у машины, которая только стояла, итог 0 л честный.
 */
function sumLiters(days: readonly DailyRow[]): number | null {
  const moved = days.filter((d) => d.distanceKm > 0);
  if (moved.length > 0 && moved.every((d) => d.liters === null)) return null;
  return days.reduce((s, d) => s + (d.liters ?? 0), 0);
}

function distinctDayCounts(days: readonly DailyRow[]): { knownDays: number; unknownDays: number } {
  const known = new Set<string>();
  const unknown = new Set<string>();
  for (const d of days) {
    if (d.distanceKm <= 0) continue;
    (d.liters === null ? unknown : known).add(d.day);
  }
  for (const k of unknown) known.delete(k);
  return { knownDays: known.size, unknownDays: unknown.size };
}

/** Итоги по машинам — больше км сверху; дни внутри — по порядку. */
export function vehicleTotals(rows: readonly DailyRow[]): VehicleTotals[] {
  const by = new Map<string, DailyRow[]>();
  for (const r of rows) (by.get(r.vehicleId) ?? by.set(r.vehicleId, []).get(r.vehicleId)!).push(r);
  return [...by.entries()]
    .map(([vehicleId, days]) => ({
      vehicleId,
      km: days.reduce((s, d) => s + d.distanceKm, 0),
      liters: sumLiters(days),
      // По дням, а не по строкам: день с передачей приходит двумя строками (05.10).
      ...distinctDayCounts(days),
      per100: per100(days),
      // Части одного дня (передача) — в порядке, в каком пришли: до передачи, потом после.
      days: [...days].sort((a, b) => a.day.localeCompare(b.day)),
    }))
    .sort((a, b) => b.km - a.km || a.vehicleId.localeCompare(b.vehicleId));
}

export function fleetTotals(list: readonly VehicleTotals[]): { km: number; liters: number | null; per100: number | null; knownDays: number; unknownDays: number } {
  const days = list.flatMap((v) => v.days);
  return {
    km: list.reduce((s, v) => s + v.km, 0),
    liters: sumLiters(days),
    per100: per100(days),
    knownDays: list.reduce((s, v) => s + v.knownDays, 0),
    unknownDays: list.reduce((s, v) => s + v.unknownDays, 0),
  };
}

/** Поиск сверху: номер (без пробелов и дефисов) или водитель, без регистра. */
export function matchesQuery(q: string, plate: string, driver: string | null): boolean {
  const norm = (s: string) => s.toLocaleLowerCase().replace(/[\s-]+/g, "");
  const n = norm(q);
  if (!n) return true;
  return norm(plate).includes(n) || (driver ? norm(driver).includes(n) : false);
}

export interface DailyCsvLabels {
  vehicle: string;
  driver: string;
  date: string;
  km: string;
  fuel: string;
  per100: string;
  noData: string;
}

/** CSV «машина × день» — то, что сверяют с заправками. Разделитель `;`, числа — в языке экрана. */
export function buildDailyCsv(
  list: readonly VehicleTotals[],
  labels: DailyCsvLabels,
  plateOf: (id: string) => string,
  /** Водитель строки: у дня с передачей их две, у каждой свой (05.10). */
  driverOf: (row: DailyRow) => string,
  num: (n: number, digits: number) => string,
  locale: string,
): string {
  const cell = (v: string) => (/[;"\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);
  const lines = [[labels.vehicle, labels.driver, labels.date, labels.km, labels.fuel, labels.per100].map(cell).join(";")];
  for (const v of list) {
    for (const d of v.days) {
      const p = d.liters !== null && d.distanceKm >= FUEL_MIN_KM ? num((d.liters / d.distanceKm) * 100, 1) : "";
      lines.push(
        [plateOf(v.vehicleId), driverOf(d), formatDate(`${d.day}T12:00:00Z`, "UTC", locale), num(d.distanceKm, 1), d.liters === null ? labels.noData : num(d.liters, 1), p]
          .map(cell)
          .join(";"),
      );
    }
  }
  return "﻿" + lines.join("\r\n") + "\r\n";
}
