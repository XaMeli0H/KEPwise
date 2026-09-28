// Чистая логика этапа 4 KEPgeo (спек 2026-09-26, § 4 «events» и «Ночной
// график»): разбор ленты событий Traccar в ключи словаря, группировка по дням
// в поясе фирмы, модель ночного графика с проверкой и подписи дней недели через
// Intl. Без I/O — всё проверяется тестами.

import { intlLocale } from "@/lib/i18n/datetime";
import { isHistoryRange, isoOrNull, rangeBounds as historyRangeBounds, rangeDays, type HistoryRange } from "./kepgeo-history";

// ═══ События ══════════════════════════════════════════════════════════════

/** Строка `GET /v1/events` как приходит от Telematic (тип Traccar сырым). */
export interface KepgeoEvent {
  id: string;
  vehicleId: string;
  type: string;
  eventTime: string;
  attributes: Record<string, unknown>;
  zoneId: number | null;
}

/**
 * Типы Traccar, которые лента знает словами. Незнакомый тип не прячем — он
 * показывается сырым (`kind: null`), чтобы человек хотя бы видел, что трекер
 * что-то сообщил, а мы — какой тип добавить.
 */
export const EVENT_KEYS: Record<string, string> = {
  deviceOnline: "kgEvOnline",
  // «Трекер затих», а не «offline» (решение владельца 28.09): так FMC150
  // ведёт себя на каждой стоянке.
  deviceOffline: "kgEvQuiet",
  deviceMoving: "kgEvMoving",
  deviceStopped: "kgEvStopped",
  deviceOverspeed: "kgEvOverspeed",
  geofenceEnter: "kgEvZoneEnter",
  geofenceExit: "kgEvZoneExit",
  ignitionOn: "kgEvIgnitionOn",
  ignitionOff: "kgEvIgnitionOff",
  commandResult: "kgEvCommand",
  alarm: "kgEvAlarm",
};

/** Иконка ленты по типу; незнакомый тип — «bell». */
export const EVENT_ICONS: Record<string, string> = {
  deviceOnline: "ok",
  deviceOffline: "clock",
  deviceMoving: "truck",
  deviceStopped: "clock",
  deviceOverspeed: "gauge",
  geofenceEnter: "map",
  geofenceExit: "map",
  ignitionOn: "zap",
  ignitionOff: "zap",
  commandResult: "key",
  alarm: "siren",
};

/** Ключ словаря для типа события; `null` — тип незнаком, показываем сырым. */
export function eventLabelKey(type: string): string | null {
  return EVENT_KEYS[type] ?? null;
}

export function eventIcon(type: string): string {
  return EVENT_ICONS[type] ?? "bell";
}

/** Скорость Traccar — в узлах; лента говорит км/ч. */
export function knotsToKmh(knots: number): number {
  return Math.round(knots * 1.852);
}

/**
 * Подробность события из атрибутов Traccar: у превышения — скорость (и предел),
 * у тревоги — её тип, у результата команды — текст ответа, у въезда/выезда —
 * имя зоны (`zoneNames` по `zoneId`; зону успели удалить — подробности нет).
 * Возвращает сырую строку без словаря: значения приходят от устройства или
 * это имя, которое дала фирма, — переводить нечего.
 */
export function eventDetail(
  e: Pick<KepgeoEvent, "type" | "attributes"> & { zoneId?: number | null },
  zoneNames: Readonly<Record<string, string>> = {},
): string | null {
  const a = e.attributes;
  switch (e.type) {
    case "geofenceEnter":
    case "geofenceExit": {
      if (e.zoneId === null || e.zoneId === undefined) return null;
      const name = zoneNames[String(e.zoneId)];
      return name ? name : null;
    }
    case "deviceOverspeed": {
      const speed = typeof a.speed === "number" ? knotsToKmh(a.speed) : null;
      const limit = typeof a.speedLimit === "number" ? knotsToKmh(a.speedLimit) : null;
      if (speed === null) return null;
      return limit !== null ? `${speed} km/h (> ${limit})` : `${speed} km/h`;
    }
    case "alarm":
      return typeof a.alarm === "string" && a.alarm ? a.alarm : null;
    case "commandResult":
      return typeof a.result === "string" && a.result ? a.result.slice(0, 120) : null;
    default:
      return null;
  }
}

/**
 * Имена зон по id из ответа `/v1/zones` — для подписи въездов и выездов в
 * ленте. Берём любую зону с id и именем, не только круг: событие могла дать
 * зона, нарисованная в вебе KEPgeo многоугольником.
 */
export function parseZoneNames(body: unknown): Record<string, string> {
  const list = Array.isArray(body) ? body : body && typeof body === "object" ? (body as { zones?: unknown }).zones : null;
  const out: Record<string, string> = {};
  if (!Array.isArray(list)) return out;
  for (const z of list) {
    if (!z || typeof z !== "object") continue;
    const o = z as Record<string, unknown>;
    const id = typeof o.id === "number" || typeof o.id === "string" ? String(o.id) : "";
    const name = typeof o.name === "string" ? o.name.trim() : "";
    if (id && name) out[id] = name;
  }
  return out;
}

/** Есть ли в ленте въезд/выезд с зоной — только тогда спрашиваем имена зон. */
export function needsZoneNames(events: readonly Pick<KepgeoEvent, "type" | "zoneId">[]): boolean {
  return events.some((e) => (e.type === "geofenceEnter" || e.type === "geofenceExit") && e.zoneId !== null);
}

export interface EventsPayload {
  events: KepgeoEvent[];
  /** Зажим по назначению трекера: `{veh_N: iso}` — истории прежней фирмы нет. */
  clamped: Record<string, string> | null;
}

/**
 * Разбор ответа `/v1/events`: строки без id/типа/времени отбрасываются, поле
 * `attributes` всегда объект. Порядок ответа — новые первыми — сохраняем, но
 * не доверяем: сортируем сами.
 */
export function parseEvents(body: unknown): EventsPayload {
  const src = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const rows = Array.isArray(src.events) ? src.events : [];
  const events: KepgeoEvent[] = [];
  for (const r of rows) {
    if (!r || typeof r !== "object") continue;
    const o = r as Record<string, unknown>;
    const type = typeof o.type === "string" ? o.type : "";
    // Время Traccar — с микросекундами и «+00:00»: Safari такое не разбирает,
    // и лента на iPhone теряла бы все строки. Нормализуем тем же `isoOrNull`,
    // что историю, — в браузер уходит чистый ISO с `Z`.
    const eventTime = isoOrNull(o.eventTime) ?? "";
    const vehicleId = typeof o.vehicleId === "string" ? o.vehicleId : "";
    if (!type || !eventTime || !vehicleId) continue;
    const id = typeof o.id === "number" || typeof o.id === "string" ? String(o.id) : `${vehicleId}:${eventTime}:${type}`;
    events.push({
      id,
      vehicleId,
      type,
      eventTime,
      attributes: o.attributes && typeof o.attributes === "object" ? (o.attributes as Record<string, unknown>) : {},
      zoneId: typeof o.zoneId === "number" ? o.zoneId : null,
    });
  }
  events.sort((a, b) => Date.parse(b.eventTime) - Date.parse(a.eventTime));
  let clamped: Record<string, string> | null = null;
  if (src.clamped && typeof src.clamped === "object") {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(src.clamped as Record<string, unknown>)) {
      const iso = isoOrNull(v);
      if (iso) out[k] = iso;
    }
    clamped = Object.keys(out).length ? out : null;
  }
  return { events, clamped };
}

/** Telematic отдаёт не больше этого; столько строк значит «есть ещё, сузь период». */
export const EVENTS_LIMIT = 200;

/** Ключ дня (YYYY-MM-DD) в поясе фирмы — по нему группируем ленту. */
export function dayKeyIn(iso: string, tz: string | null): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tz || "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

export interface EventDay {
  day: string;
  events: KepgeoEvent[];
}

/** Группировка по дню фирмы, порядок дней — от новых к старым (как лента). */
export function groupByDay(events: KepgeoEvent[], tz: string | null): EventDay[] {
  const map = new Map<string, KepgeoEvent[]>();
  for (const e of events) {
    const day = dayKeyIn(e.eventTime, tz);
    const list = map.get(day);
    if (list) list.push(e);
    else map.set(day, [e]);
  }
  return [...map.entries()]
    .sort(([a], [b]) => (a < b ? 1 : a > b ? -1 : 0))
    .map(([day, list]) => ({ day, events: list }));
}

// ═══ Период ленты ═════════════════════════════════════════════════════════

/**
 * Период ленты — те же кнопки, что у истории (владелец 28.09: «везде
 * одинаково»): «Вчера · Сегодня · Этот месяц · Период». Старые `24h`/`7d` из
 * ссылок остаются понятными. Предел провайдера — 31 сутки.
 */
export type EventsRange = HistoryRange;
/** Контракт: события — не дольше 31 суток за запрос. */
export const EVENTS_MAX_DAYS = 31;
export const DEFAULT_EVENTS_RANGE: EventsRange = "today";

export function isEventsRange(v: unknown): v is EventsRange {
  return isHistoryRange(v) && rangeDays(v) <= EVENTS_MAX_DAYS;
}

/**
 * Границы периода ISO по кнопке — ТЕ ЖЕ, что у истории (`kepgeo-history`,
 * `rangeBounds`): одно слово на двух экранах значит один и тот же период
 * (qa/decisions.md, 26.09); считает сервер с поясом организации, не телефон.
 */
export function rangeBounds(range: EventsRange, now: Date, tz: string | null): { since: string; until: string } {
  return historyRangeBounds(range, now, tz);
}

/**
 * Нормализация произвольного периода: негодные даты → последние сутки, `until`
 * не позже «сейчас», длиннее 31 суток — зажимаем `since`. Возвращает, зажали ли.
 */
export function normalizeBounds(
  since: unknown,
  until: unknown,
  now: Date,
): { since: string; until: string; clipped: boolean } {
  const untilMs = typeof until === "string" && !Number.isNaN(Date.parse(until)) ? Math.min(Date.parse(until), now.getTime()) : now.getTime();
  let sinceMs = typeof since === "string" && !Number.isNaN(Date.parse(since)) ? Date.parse(since) : untilMs - 24 * 3_600_000;
  let clipped = false;
  if (sinceMs >= untilMs) sinceMs = untilMs - 24 * 3_600_000;
  const maxMs = EVENTS_MAX_DAYS * 24 * 3_600_000;
  if (untilMs - sinceMs > maxMs) {
    sinceMs = untilMs - maxMs;
    clipped = true;
  }
  return { since: new Date(sinceMs).toISOString(), until: new Date(untilMs).toISOString(), clipped };
}

// ═══ Ночной график ════════════════════════════════════════════════════════

/** Тело `/v1/vehicles/{id}/schedule`: рабочее время, вне его — блокировка. */
export interface NightSchedule {
  enabled: boolean;
  tz: string;
  /** Начало работы «HH:MM» — в это время график сам открывает свою блокировку. */
  workFrom: string;
  /** Конец работы «HH:MM»; после него стоящая машина запирается раз за ночь. */
  workUntil: string;
  /** ISO-дни недели 1 (пн) … 7 (вс). */
  workDays: number[];
}

/** То, что вводит человек: пояс ставит сервер из настроек фирмы. */
export type ScheduleInput = Pick<NightSchedule, "workFrom" | "workUntil" | "workDays">;

const HHMM = /^([01]\d|2[0-3]):([0-5]\d)$/;

export function isHHMM(v: unknown): v is string {
  return typeof v === "string" && HHMM.test(v);
}

export type ScheduleError = "time" | "days" | "same";

/**
 * Проверка ввода: время строго «HH:MM», дни — непустое подмножество 1..7 без
 * повторов, начало и конец не совпадают (нулевое рабочее время — это не
 * график, а вечная блокировка). Ночь через полночь (22:00 → 06:00) — норма.
 */
export function validateSchedule(input: unknown): { ok: true; value: ScheduleInput } | { ok: false; error: ScheduleError } {
  const o = input && typeof input === "object" ? (input as Record<string, unknown>) : {};
  if (!isHHMM(o.workFrom) || !isHHMM(o.workUntil)) return { ok: false, error: "time" };
  if (o.workFrom === o.workUntil) return { ok: false, error: "same" };
  if (!Array.isArray(o.workDays) || o.workDays.length === 0) return { ok: false, error: "days" };
  const days = [...new Set(o.workDays)].filter((d): d is number => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 7).sort((a, b) => a - b);
  if (days.length !== o.workDays.length) return { ok: false, error: "days" };
  return { ok: true, value: { workFrom: o.workFrom, workUntil: o.workUntil, workDays: days } };
}

/** Конец работы раньше начала — рабочее время идёт через полночь. */
export function isOvernight(s: Pick<NightSchedule, "workFrom" | "workUntil">): boolean {
  return s.workUntil < s.workFrom;
}

/** Разбор ответа `{schedule, running}`; негодный график считаем отсутствующим. */
export function parseScheduleResponse(body: unknown): { schedule: NightSchedule | null; running: boolean } {
  const src = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const running = src.running !== false;
  const s = src.schedule && typeof src.schedule === "object" ? (src.schedule as Record<string, unknown>) : null;
  if (!s) return { schedule: null, running };
  const v = validateSchedule(s);
  if (!v.ok) return { schedule: null, running };
  return {
    schedule: {
      enabled: s.enabled !== false,
      tz: typeof s.tz === "string" && s.tz ? s.tz : "Europe/Berlin",
      ...v.value,
    },
    running,
  };
}

/** Порядок дней в чипах — с понедельника. */
export const WEEK_DAYS: readonly number[] = [1, 2, 3, 4, 5, 6, 7];

/** Короткие подписи дней 1..7 на языке человека («Mo», «пн») через Intl. */
export function weekdayLabels(locale: string, tz: string | null = null): Record<number, string> {
  const fmt = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: tz || "Europe/Berlin" });
  const out: Record<number, string> = {};
  // 2024-01-01 — понедельник; полдень UTC, чтобы пояс не сдвинул дату.
  for (const d of WEEK_DAYS) out[d] = fmt.format(new Date(Date.UTC(2024, 0, d, 12)));
  return out;
}

/**
 * Дни списком, подряд идущие — диапазоном: [1,2,3,4,5] → «Mo–Fr», [1,3,5] →
 * «Mo, Mi, Fr», [1,2,3,5] → «Mo–Mi, Fr». Два подряд — через запятую.
 */
export function daysLabel(days: number[], labels: Record<number, string>): string {
  const sorted = [...new Set(days)].sort((a, b) => a - b);
  const runs: number[][] = [];
  for (const d of sorted) {
    const last = runs[runs.length - 1];
    if (last && last[last.length - 1] === d - 1) last.push(d);
    else runs.push([d]);
  }
  return runs
    .map((run) => (run.length >= 3 ? `${labels[run[0]]}–${labels[run[run.length - 1]]}` : run.map((d) => labels[d]).join(", ")))
    .join(", ");
}
