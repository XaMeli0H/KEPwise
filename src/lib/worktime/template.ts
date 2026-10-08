// src/lib/worktime/template.ts — «Заполнить будни» (§ 6.2 спека). Чистая функция, без I/O.
//
// Берёт дни-колонки месяца из `monthCalendar` (воскресенья и нерабочие субботы там уже
// пропущены, праздники земли — «F») и превращает их в записи для сотрудника.
// Решение контролёра 6: 24.12 и 31.12 («B» в календаре) шаблон заполняет как обычные
// рабочие дни — на них часы бывают, и пустая клетка выглядела бы пропуском.
import type { MonthDay } from "@/lib/fleet-usage/calendar";
import type { DayEntry } from "./types";

export interface TemplateInput {
  calendar: MonthDay[];
  /** Занятость сотрудника, обе границы включительно; null = открыто. */
  range: { start: string | null; end: string | null };
  /** Даты, где запись уже есть: шаблон их не трогает. */
  existing: Set<string>;
  /** Даты виртуальных дней (отпуск, больничный из KEPwise): шаблон их не трогает. */
  blocked: Set<string>;
  /** Минуты рабочего дня. */
  minutes: number;
}

export function templateDays(input: TemplateInput): { days: DayEntry[] } {
  const { range, existing, blocked } = input;
  const days: DayEntry[] = [];
  const sorted = [...input.calendar].sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
  for (const { day, kind } of sorted) {
    if (existing.has(day) || blocked.has(day)) continue;
    if (range.start && day < range.start) continue;
    if (range.end && day > range.end) continue;
    // Праздник сильнее часов: в праздник человек не работает по шаблону.
    if (kind === "F") days.push({ date: day, minutes: null, code: "F", absentMinutes: null });
    else days.push({ date: day, minutes: input.minutes, code: null, absentMinutes: null });
  }
  return { days };
}
