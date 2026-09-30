// src/lib/telematics/kepgeo-locks.ts — раздел «Блокировки» KEPgeo (владелец 30.09):
// один график многим машинам, чистая логика без сети.
//
// Слова и модель провайдера расходятся намеренно. Человек думает окном
// блокировки: «запирать с 20:00 до 06:00». Провайдер хранит рабочее время:
// «работает с 06:00 до 20:00», а вне его машина заперта — и невыбранный день
// заперт целиком. Переворот живёт здесь, в одном месте: экран говорит окном,
// провайдер получает рабочее время (прогулка 30.09, п. 1 — ввести окно в поля
// рабочего времени значило бы запереть парк днём).
import { isOvernight, validateSchedule, type NightSchedule, type ScheduleInput } from "./kepgeo-events";

/** Что человек вводит в форме «Блокировки». */
export interface LockWindow {
  /** «Блокировать с» — конец рабочего времени у провайдера. */
  lockFrom: string;
  /** «до» — начало рабочего времени у провайдера. */
  lockUntil: string;
  /** Дни, когда машина работает (ISO 1–7); в остальные — заперта весь день. */
  workDays: number[];
}

export function lockToWork(w: LockWindow): ScheduleInput {
  return { workFrom: w.lockUntil, workUntil: w.lockFrom, workDays: [...w.workDays].sort((a, b) => a - b) };
}

export function workToLock(s: Pick<NightSchedule, "workFrom" | "workUntil" | "workDays">): LockWindow {
  return { lockFrom: s.workUntil, lockUntil: s.workFrom, workDays: [...s.workDays] };
}

/** Одно и то же правило (пояс не сравниваем — его ставит сервер фирмы). */
export function sameSchedule(a: ScheduleInput | null, b: ScheduleInput | null): boolean {
  if (!a || !b) return a === b;
  return a.workFrom === b.workFrom && a.workUntil === b.workUntil && a.workDays.join(",") === b.workDays.join(",");
}

/**
 * Сколько из выбранных машин уже живут по ДРУГОМУ графику — перед «Задать»
 * экран предупреждает, что он будет заменён (прогулка 30.09, п. 5).
 */
export function replacedCount(selected: readonly string[], schedules: Readonly<Record<string, NightSchedule | null>>, target: ScheduleInput): number {
  return selected.filter((id) => {
    const cur = schedules[id];
    return cur != null && !sameSchedule(cur, target);
  }).length;
}

/**
 * Сколько из выбранных машин сейчас БЕЗ графика: после «Задать» они впервые
 * начнут запираться — об этом экран говорит отдельно от замены (QA 30.09).
 * Графики не прочитаны (`undefined`) — не считаем: «без графика» было бы догадкой.
 */
export function startsLockingCount(selected: readonly string[], schedules: Readonly<Record<string, NightSchedule | null | undefined>>): number {
  return selected.filter((id) => id in schedules && schedules[id] === null).length;
}

/** Сколько РАЗНЫХ графиков у выбранных — «Убрать» снимет их все (QA 30.09). */
export function distinctSchedulesCount(selected: readonly string[], schedules: Readonly<Record<string, NightSchedule | null | undefined>>): number {
  const keys = new Set<string>();
  for (const id of selected) {
    const s = schedules[id];
    if (s) keys.add(scheduleNote(s));
  }
  return keys.size;
}

/**
 * Окно блокировки внутри одного дня («с 08:00 до 17:00») даёт провайдеру
 * рабочее время через полночь (17:00 → 08:00): машина заперта ДНЁМ. Форма
 * окна прячет этот переворот, поэтому экран предупреждает (QA 30.09).
 */
export function isDaytimeLock(work: Pick<ScheduleInput, "workFrom" | "workUntil">): boolean {
  return isOvernight(work);
}

/**
 * Прежний график машины для строки журнала команд: «06:00-20:00 d=12345»,
 * «none» — графика не было, «unknown» — прочитать не удалось. Кто поменял
 * график массово, должен видеть в «Действиях», что было до него (QA 30.09).
 */
export function scheduleNote(s: Pick<ScheduleInput, "workFrom" | "workUntil" | "workDays"> | null | undefined): string {
  if (s === undefined) return "unknown";
  if (s === null) return "none";
  return `${s.workFrom}-${s.workUntil} d=${s.workDays.join("")}`;
}

/** `GET /v1/schedules` → графики по `veh_N`; негодный график — как отсутствующий. */
export function parseSchedulesList(body: unknown): { schedules: Record<string, NightSchedule | null>; running: boolean } {
  const src = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const running = src.running !== false;
  const schedules: Record<string, NightSchedule | null> = {};
  for (const raw of Array.isArray(src.schedules) ? src.schedules : []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.vehicleId !== "string" || !r.vehicleId) continue;
    const s = r.schedule && typeof r.schedule === "object" ? (r.schedule as Record<string, unknown>) : null;
    const v = s ? validateSchedule(s) : null;
    schedules[r.vehicleId] =
      s && v?.ok ? { enabled: s.enabled !== false, tz: typeof s.tz === "string" && s.tz ? s.tz : "Europe/Berlin", ...v.value } : null;
  }
  return { schedules, running };
}

export interface BulkResult {
  vehicleId: string;
  ok: boolean;
  /** Код отказа провайдера (`not-found`, `upstream`) или `null`. */
  reason: string | null;
}

/** `PUT /v1/schedules` → итог по машинам. Машина без строки в ответе — «не принято». */
export function parseBulkResults(body: unknown, asked: readonly string[]): BulkResult[] {
  const src = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
  const got = new Map<string, BulkResult>();
  for (const raw of Array.isArray(src.results) ? src.results : []) {
    if (!raw || typeof raw !== "object") continue;
    const r = raw as Record<string, unknown>;
    if (typeof r.vehicleId !== "string") continue;
    got.set(r.vehicleId, { vehicleId: r.vehicleId, ok: r.ok === true, reason: r.ok === true ? null : typeof r.reason === "string" ? r.reason : "unknown" });
  }
  return [...new Set(asked)].map((id) => got.get(id) ?? { vehicleId: id, ok: false, reason: "unknown" });
}
