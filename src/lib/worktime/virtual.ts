/**
 * Виртуальные дни (§ 3.2 спека): K / U / UU / F, которые месяц берёт из KEPwise —
 * больничных, отпусков и праздников земли. В базе их нет: исправили отпуск —
 * месяц пересчитался. Чистый модуль, без I/O.
 */
import { monthBounds } from "@/lib/fleet-usage/calendar";
import { addDays } from "@/lib/tourenplanung/week";
import type { KepwiseAbsence } from "./checks";
import type { DayCode, DayRecord } from "./types";

export interface VirtualInput {
  /** «YYYY-MM» */
  month: string;
  /** Рабочие дни недели фирмы в месяце (колонки monthCalendar). */
  workdays: ReadonlySet<string>;
  /** Праздники земли в месяце. */
  holidays: ReadonlySet<string>;
  /** Занятость сотрудника. */
  range: { start: string | null; end: string | null };
  /** Отсутствия по датам — из absenceMap (сильнейшее на дату). */
  absences: ReadonlyMap<string, KepwiseAbsence>;
  /** Сохранённые дни сотрудника по датам. */
  saved: Readonly<Record<string, DayRecord>>;
  /** Провайдер (маска): больничный — «X». */
  masked: boolean;
}

/** Код виртуального дня по виду отсутствия; null — день закрыт, но без кода («прочее»). */
function absenceCode(kind: KepwiseAbsence, masked: boolean): DayCode | null {
  switch (kind) {
    case "sick":
      return masked ? "X" : "K";
    case "hidden":
      return "X";
    case "vacation":
      return "U";
    case "unpaid":
      return "UU";
    case "other":
      return null;
  }
}

/**
 * Дата → виртуальный день (source "kepwise", confirmed true, edited false).
 * Только рабочие дни недели фирмы в пределах занятости. Сохранённый день сильнее —
 * кроме неподтверждённого дня шаблона: отсутствие, пришедшее позже, его перекрывает.
 * Праздник сильнее отсутствия. «Прочее» записи не даёт, дата уходит в `closedDates`
 * (закрыта для D-EMPTY).
 */
export function virtualDays(i: VirtualInput): { days: Record<string, DayRecord>; closedDates: Set<string> } {
  const days: Record<string, DayRecord> = {};
  const closedDates = new Set<string>();
  const { first, last } = monthBounds(i.month);
  for (let date = first; date <= last; date = addDays(date, 1)) {
    if (!i.workdays.has(date)) continue;
    if (i.range.start !== null && date < i.range.start) continue;
    if (i.range.end !== null && date > i.range.end) continue;

    const holiday = i.holidays.has(date);
    const kind = i.absences.get(date);
    if (!holiday && kind === undefined) continue;

    const saved = i.saved[date];
    if (saved && !(saved.source === "template" && !saved.confirmed)) continue;

    const code: DayCode | null = holiday ? "F" : absenceCode(kind as KepwiseAbsence, i.masked);
    if (code === null) {
      closedDates.add(date);
      continue;
    }
    days[date] = { date, minutes: null, code, absentMinutes: null, source: "kepwise", confirmed: true, edited: false };
  }
  return { days, closedDates };
}
