// src/lib/worktime/day-payload.ts — форма входа дня для worktime_save_days (233).
//
// Чистый модуль (без I/O): server action saveDays проверяет каждый день здесь, чтобы
// отказ называл причину до похода в базу. Правила — те же, что у функции базы:
// минуты 0..1440 (больше — 'duration_too_long'), код из списка или "X" (скрытый маской
// больничный), часы отсутствия только у SA/SU, у K/X/U/UU/WE/FREI часов нет
// ('code_with_hours', model.dayError). Выход — ровно ключи, которые функция принимает:
// любой другой ключ она отвергает ('bad_input'), поэтому лишнее из входа не протекает.
import { ActionError } from "@/lib/actions/action-error";
import { DAY_CODES } from "./day-input";
import { MAX_DAY_MINUTES, dayError, type DayCode, type DayEntry } from "./model";

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const CODES: readonly DayCode[] = [...DAY_CODES, "X"];

/** Элемент p_days: день или стирание. */
export type DayPayload =
  | {
      date: string;
      minutes: number | null;
      code: DayCode | null;
      absent_minutes: number | null;
    }
  | { date: string; clear: true };

function bad(): never {
  throw new ActionError("errWorktimeBadInput");
}

/** Настоящая календарная дата «YYYY-MM-DD» (не 2026-02-30). */
export function isIsoDate(v: unknown): v is string {
  if (typeof v !== "string" || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

function minutesOrNull(v: unknown): number | null {
  if (v == null) return null;
  if (typeof v !== "number" || !Number.isInteger(v) || v < 0) bad();
  return v;
}

/** Проверенный день пакета → элемент p_days. `month` — «YYYY-MM», дата обязана быть в нём. */
export function dayPayload(raw: unknown, month: string): DayPayload {
  if (!raw || typeof raw !== "object") bad();
  const r = raw as Record<string, unknown>;
  if (!isIsoDate(r.date)) throw new ActionError("errDateInvalid");
  const date = r.date;
  if (!date.startsWith(`${month}-`)) bad();
  if (r.clear === true) return { date, clear: true };

  const minutes = minutesOrNull(r.minutes);
  // Часов больше суток — человек ошибся в записи, а не в формате: своя причина.
  if (minutes !== null && minutes > MAX_DAY_MINUTES) throw new ActionError("errWorktimeDurationTooLong");
  const absentMinutes = minutesOrNull(r.absentMinutes);
  if (absentMinutes !== null && absentMinutes > MAX_DAY_MINUTES) bad();
  const code = r.code == null || r.code === "" ? null : CODES.includes(r.code as DayCode) ? (r.code as DayCode) : bad();

  const e: DayEntry = { date, minutes, code, absentMinutes };
  const err = dayError(e);
  if (err === "code_with_hours") throw new ActionError("errWorktimeCodeWithHours");
  // База отвечает на «часы отсутствия без SA/SU» тем же bad_input.
  if (err === "absent_without_code") bad();
  return { date, minutes, code, absent_minutes: absentMinutes };
}
