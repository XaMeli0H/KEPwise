/**
 * Общие типы учёта рабочего времени (§ 3.1 спека). Чистые типы, без I/O.
 * Импортировать можно отсюда или из `./model` (там реэкспорт).
 */

/** Код дня. "X" — отсутствие, скрытое от провайдера маской (на деле — больничный). */
export type DayCode = "K" | "U" | "UU" | "F" | "SA" | "SU" | "WE" | "FREI" | "X";

export interface DayEntry {
  /** ISO-дата дня (часы относятся к ней и её месяцу). */
  date: string;
  /** Отработанные минуты дня (0..1440); null — не внесено. */
  minutes: number | null;
  code: DayCode | null;
  /** Для SA/SU: сколько минут человек отсутствовал. */
  absentMinutes: number | null;
}

export interface DayRecord extends DayEntry {
  /** "kepwise" — виртуальный день: считается из данных KEPwise, в базе строки нет. */
  source: "manual" | "template" | "kepwise";
  confirmed: boolean;
  edited: boolean;
}
