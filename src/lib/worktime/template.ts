// src/lib/worktime/template.ts — «Заполнить будни» (§ 6.2 спека). Чистая функция, без I/O.
//
// Берёт дни-колонки месяца из `monthCalendar` (воскресенья и нерабочие субботы там уже
// пропущены, праздники земли — «F») и превращает их в записи для сотрудника.
// Решение контролёра 6: 24.12 и 31.12 («B» в календаре) шаблон заполняет как обычные
// рабочие дни — на них часы бывают, и пустая клетка выглядела бы пропуском.
import type { MonthDay } from "@/lib/fleet-usage/calendar";
import type { DayCode, DayEntry } from "./types";

export type TemplateAbsence = "vacation" | "unpaid" | "other" | "sick";
export type TemplateNote = "no_federal_state" | "other_leave";

export interface TemplateInput {
  calendar: MonthDay[];
  /** Занятость сотрудника, обе границы включительно; null = открыто. */
  range: { start: string | null; end: string | null };
  /** Даты, где запись уже есть: шаблон их не трогает. */
  existing: Set<string>;
  absences: Map<string, TemplateAbsence>;
  startsAt: string;
  endsAt: string;
  pauseMinutes: number;
  /** Нет земли у локации и фирмы: праздники не учтены. */
  federalStateMissing: boolean;
}

const ABSENCE_CODE: Record<Exclude<TemplateAbsence, "other">, DayCode> = {
  vacation: "U",
  unpaid: "UU",
  sick: "K",
};

const entry = (date: string, p: Partial<DayEntry>): DayEntry => ({
  date,
  startsAt: null,
  endsAt: null,
  pauseMinutes: null,
  code: null,
  absentMinutes: null,
  writtenMinutes: null,
  recordedOn: null,
  ...p,
});

export function templateDays(input: TemplateInput): { days: DayEntry[]; notes: TemplateNote[] } {
  const { range, existing, absences } = input;
  const days: DayEntry[] = [];
  const notes: TemplateNote[] = [];
  const note = (n: TemplateNote) => {
    if (!notes.includes(n)) notes.push(n);
  };
  if (input.federalStateMissing) note("no_federal_state");

  const sorted = [...input.calendar].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  for (const { day, kind } of sorted) {
    if (existing.has(day)) continue;
    if (range.start && day < range.start) continue;
    if (range.end && day > range.end) continue;

    // Праздник сильнее отсутствия: в праздник человек не «в отпуске».
    if (kind === "F") {
      days.push(entry(day, { code: "F" }));
      continue;
    }
    const absence = absences.get(day);
    if (absence === "other") {
      note("other_leave");
      continue;
    }
    if (absence) {
      days.push(entry(day, { code: ABSENCE_CODE[absence] }));
      continue;
    }
    days.push(entry(day, { startsAt: input.startsAt, endsAt: input.endsAt, pauseMinutes: input.pauseMinutes }));
  }
  return { days, notes };
}
