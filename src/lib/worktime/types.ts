/**
 * Общие типы учёта рабочего времени (§ 3.1 спека). Чистые типы, без I/O.
 * Импортировать можно отсюда или из `./model` (там реэкспорт).
 */

/** Код дня. "X" — отсутствие, скрытое от провайдера маской (на деле — больничный). */
export type DayCode = "K" | "U" | "UU" | "F" | "SA" | "SU" | "WE" | "FREI" | "X";

export interface DayEntry {
  /** ISO-дата начала смены (часы относятся к ней и её месяцу). */
  date: string;
  /** "HH:MM" */
  startsAt: string | null;
  /** "HH:MM"; раньше startsAt = смена через полночь. */
  endsAt: string | null;
  pauseMinutes: number | null;
  code: DayCode | null;
  /** Для SA/SU: сколько минут человек отсутствовал. */
  absentMinutes: number | null;
  writtenMinutes: number | null;
  recordedOn: string | null;
}

export interface DayRecord extends DayEntry {
  netMinutes: number | null;
  source: "manual" | "template" | "scan";
  confirmed: boolean;
  edited: boolean;
}
