// src/lib/fleet-usage/grid.ts — сетка листа «Использование машин» (Fahrzeugeinsatz).
//
// Чистая логика: по машинам и дням месяца — код дня E/W/S, доли по машине,
// число машин в E за день и итоги. Правила — спек 2026-10-03 (раздел B и
// «Решения после прогулки» 4–9):
//
// Код дня, по убыванию приоритета:
//   1. ручная отметка диспетчера (последняя по времени; «авто» = снять отметку);
//   2. E — KEPgeo: пробег за день не меньше USAGE_MIN_KM;
//   3. W — машина в любой момент дня была «в ремонте» или «не на ходу»;
//   4. E — по плану туров ехал водитель машины НА ТОТ ДЕНЬ (журнал закреплений,
//      plan.ts) или его тур (водитель — якорь, v0.19: туры живут на сотруднике).
//      Только рабочие дни, с PLAN_SINCE — раньше плана туров в системе не было, и
//      Stammfahrer «ездил» бы задним числом — подпись «E laut Tourenplanung»;
//   5. S — иначе.
// Колонки F и B пусты всегда и в рабочие дни не входят. День до появления
// машины в парке или после её архива — пусто. Будущие дни текущего месяца —
// только ручная отметка, автоматики там нет; дальше сегодня + 31 день отметку
// не примет и сервер (триггер 217), поэтому такие ячейки не редактируются.
//
// Доли — от рабочих дней месяца, когда машина была в парке, и только ДО ВЧЕРА
// включительно (решение владельца 03.10): сегодняшний день ещё идёт — KEPgeo
// не досчитал, диспетчер не отметил. Текущий месяц — «Stand <вчера>», сегодняшняя
// ячейка видна, но помечена «heute — vorläufig» и в доли не входит.
import { addDays } from "@/lib/tourenplanung/week";
import type { MonthDay } from "./calendar";

export type UsageCode = "E" | "W" | "S";
export const USAGE_CODES: readonly UsageCode[] = ["E", "W", "S"];

/** Пробег за день, с которого KEPgeo считает машину в работе (спек, решение 4). */
export const USAGE_MIN_KM = 5;

/**
 * С этого дня в системе есть план туров (Tourenplanung, 09.2026). Раньше доска
 * всё равно «знает» Stammfahrer'а из сегодняшнего закрепления — и E по плану
 * выдумал бы прошлое. До этой даты без ручной отметки и KEPgeo день = S.
 */
export const PLAN_SINCE = "2026-09-01";

export type CellSource = "manual" | "kepgeo" | "status" | "plan" | "default";

export interface UsageCell {
  day: string;
  /** Итоговый код; null — пусто (F/B, вне парка, будущий день без отметки). */
  code: UsageCode | null;
  source: CellSource | null;
  /** Что стояло бы без ручной отметки — экран показывает его после «авто». */
  auto: UsageCode | null;
  /** Источник автоматического кода. */
  autoSource: CellSource | null;
  /** Ручная отметка, если стоит. */
  manual: UsageCode | null;
  /** Можно ли поставить отметку: рабочий день, машина в парке, не дальше сегодня + 31. */
  editable: boolean;
}

export interface UsageVehicle {
  id: string;
  plate: string;
  fleetNumber: string;
  /** Первый день в парке: in_fleet_since, иначе дата заведения. */
  fromDay: string;
  /** Дата заведения подставлена за пустое «в парке с» — примечание «ab Anlage im System». */
  fromCreated: boolean;
  /** День архивации (в поясе фирмы) — последний день в парке; null — в парке. */
  untilDay: string | null;
}

export interface UsageMarkRow {
  vehicleId: string;
  day: string;
  code: UsageCode | null;
  createdAt: string;
  id: string;
}

export interface UsageInput {
  calendar: readonly MonthDay[];
  today: string;
  vehicles: readonly UsageVehicle[];
  marks: readonly UsageMarkRow[];
  /** km по `${vehicleId}|${day}`. */
  km: ReadonlyMap<string, number>;
  /** `${vehicleId}|${day}` — машина в этот день была в ремонте / не на ходу. */
  workshop: ReadonlySet<string>;
  /** `${vehicleId}|${day}` — E по плану туров: водитель машины на этот день или его тур ехал (plan.ts). */
  planned: ReadonlySet<string>;
}

export interface UsageRow {
  vehicle: UsageVehicle;
  cells: UsageCell[];
  /** Рабочие дни в парке до вчера включительно — знаменатель долей. */
  counted: number;
  shares: Record<UsageCode, number>;
  /** E только по плану туров — пометка «E laut Tourenplanung». */
  planE: number;
}

export interface UsageGrid {
  rows: UsageRow[];
  /** Машин в E по дням календаря (F/B — 0). */
  eByDay: number[];
  /** Сумма долей по всем машинам («машин в среднем в работе»). */
  totals: Record<UsageCode, number>;
  /** Есть ли хоть одна ячейка «E по плану». */
  anyPlanE: boolean;
  /** Есть ли машина с датой заведения вместо «в парке с». */
  anyFromCreated: boolean;
  /** Посчитанных дней по всем машинам; 0 — долей ещё нет (будущий месяц, первый день), итог «—». */
  counted: number;
}

export const cellKey = (a: string, day: string) => `${a}|${day}`;

/** Действующая ручная отметка по машине и дню: последняя по (created_at, id); null-код снимает отметку. */
export function resolveMarks(marks: readonly UsageMarkRow[]): Map<string, UsageCode> {
  const sorted = [...marks].sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.id.localeCompare(b.id));
  const out = new Map<string, UsageCode>();
  for (const m of sorted) {
    const key = cellKey(m.vehicleId, m.day);
    if (m.code) out.set(key, m.code);
    else out.delete(key);
  }
  return out;
}

/** Машина в парке в этот день. */
export function inFleet(v: Pick<UsageVehicle, "fromDay" | "untilDay">, day: string): boolean {
  return v.fromDay <= day && (v.untilDay === null || day <= v.untilDay);
}

/** Строки листа: машины, бывшие в парке хоть один рабочий день месяца. */
export function vehiclesInMonth<T extends Pick<UsageVehicle, "fromDay" | "untilDay">>(
  vehicles: readonly T[],
  calendar: readonly MonthDay[],
): T[] {
  const work = calendar.filter((d) => d.kind === "work").map((d) => d.day);
  return vehicles.filter((v) => work.some((d) => inFleet(v, d)));
}

/** Автоматический код рабочего дня (без ручной отметки). null — будущий день. */
export function autoCode(
  v: Pick<UsageVehicle, "id">,
  day: string,
  today: string,
  km: ReadonlyMap<string, number>,
  workshop: ReadonlySet<string>,
  planned: ReadonlySet<string>,
): { code: UsageCode; source: CellSource } | null {
  if (day > today) return null;
  const key = cellKey(v.id, day);
  if ((km.get(key) ?? 0) >= USAGE_MIN_KM) return { code: "E", source: "kepgeo" };
  if (workshop.has(key)) return { code: "W", source: "status" };
  if (day >= PLAN_SINCE && planned.has(key)) return { code: "E", source: "plan" };
  return { code: "S", source: "default" };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

/** Ячейки машины по календарю — без итогов. */
function rowCells(v: UsageVehicle, input: UsageInput, manual: ReadonlyMap<string, UsageCode>): UsageCell[] {
  const lastEditable = addDays(input.today, 31);
  return input.calendar.map((d): UsageCell => {
    const editable = d.kind === "work" && inFleet(v, d.day) && d.day <= lastEditable;
    if (!editable) return { day: d.day, code: null, source: null, auto: null, autoSource: null, manual: null, editable };
    const auto = autoCode(v, d.day, input.today, input.km, input.workshop, input.planned);
    const mark = manual.get(cellKey(v.id, d.day)) ?? null;
    return {
      day: d.day,
      code: mark ?? auto?.code ?? null,
      source: mark ? "manual" : (auto?.source ?? null),
      auto: auto?.code ?? null,
      autoSource: auto?.source ?? null,
      manual: mark,
      editable,
    };
  });
}

/**
 * Итоги по готовым ячейкам: доли машины, E за день, суммы. Отдельно от сборки —
 * экран после отметки пересчитывает итоги у себя, без нового чтения KEPgeo.
 */
export function summarize(
  rows: readonly Pick<UsageRow, "vehicle" | "cells">[],
  calendarLength: number,
  today: string,
): UsageGrid {
  const eByDay = Array.from({ length: calendarLength }, () => 0);
  const totals: Record<UsageCode, number> = { E: 0, W: 0, S: 0 };
  const out: UsageRow[] = rows.map(({ vehicle, cells }) => {
    const counts: Record<UsageCode, number> = { E: 0, W: 0, S: 0 };
    let counted = 0;
    let planE = 0;
    cells.forEach((c, i) => {
      if (c.code === "E") eByDay[i]++;
      // Сегодня — «vorläufig»: в доли не входит (решение владельца 03.10).
      if (c.code && c.day < today) {
        counted++;
        counts[c.code]++;
        if (c.source === "plan") planE++;
      }
    });
    const shares: Record<UsageCode, number> = {
      E: counted ? counts.E / counted : 0,
      W: counted ? counts.W / counted : 0,
      S: counted ? counts.S / counted : 0,
    };
    for (const k of USAGE_CODES) totals[k] += shares[k];
    return { vehicle, cells, counted, shares, planE };
  });
  return {
    rows: out,
    eByDay,
    totals: { E: round2(totals.E), W: round2(totals.W), S: round2(totals.S) },
    anyPlanE: out.some((r) => r.planE > 0),
    anyFromCreated: out.some((r) => r.vehicle.fromCreated),
    counted: out.reduce((n, r) => n + r.counted, 0),
  };
}

export function buildUsageGrid(input: UsageInput): UsageGrid {
  const manual = resolveMarks(input.marks);
  const rows = vehiclesInMonth(input.vehicles, input.calendar).map((vehicle) => ({
    vehicle,
    cells: rowCells(vehicle, input, manual),
  }));
  return summarize(rows, input.calendar.length, input.today);
}

/**
 * Отметка поставлена (или снята — `code = null`): ячейка берёт отметку или свой
 * автоматический код, итоги пересчитываются. Экран применяет её сразу, не
 * дожидаясь сервера и не перечитывая KEPgeo (спек, решение 8).
 */
export function applyMark(grid: UsageGrid, vehicleId: string, day: string, code: UsageCode | null, today: string): UsageGrid {
  const rows = grid.rows.map((r) => {
    if (r.vehicle.id !== vehicleId) return r;
    const cells = r.cells.map((c) => {
      if (c.day !== day || !c.editable) return c;
      return { ...c, manual: code, code: code ?? c.auto, source: code ? ("manual" as const) : c.autoSource };
    });
    return { vehicle: r.vehicle, cells };
  });
  const len = grid.rows[0]?.cells.length ?? grid.eByDay.length;
  return summarize(rows, len, today);
}
