// src/lib/i18n/calendar-grid.ts — сетка месяца для своего календаря в поле даты (15.10).
//
// Системный календарь `<input type="date">` на iPhone не открывался вовсе: иконка звала
// `showPicker()` у невидимого поля, а iOS показывает выбор даты только от касания самого
// поля. Водители выходили из приложения посмотреть календарь. Свой календарь рисуем сами,
// здесь — только арифметика дат, без DOM и без часового пояса: всё в ISO «ГГГГ-ММ-ДД»,
// месяц — 0..11, как у `Date`.

import { intlLocale } from "./datetime";

export type CalendarDay = {
  iso: string;
  day: number;
  /** День соседнего месяца, дорисованный до полной недели. */
  outside: boolean;
  /** 0 = понедельник … 6 = воскресенье. */
  weekday: number;
};

export const pad2 = (n: number) => String(n).padStart(2, "0");
export const isoOf = (y: number, m: number, d: number) => `${y}-${pad2(m + 1)}-${pad2(d)}`;

/** ISO → [год, месяц 0..11]; не ISO — `null`. */
export function monthOf(iso: string | null | undefined): [number, number] | null {
  const m = /^(\d{4})-(\d{2})-\d{2}$/.exec(iso ?? "");
  return m ? [Number(m[1]), Number(m[2]) - 1] : null;
}

/** Сдвиг месяца с переходом через год: (2026, 11) + 1 → (2027, 0). */
export function addMonths(y: number, m: number, delta: number): [number, number] {
  const total = y * 12 + m + delta;
  return [Math.floor(total / 12), ((total % 12) + 12) % 12];
}

/**
 * Месяц целыми неделями с понедельника: в Германии неделя начинается с него
 * (DIN 1355), и так же её рисует наш календарь смен. Строк 4–6 — сколько нужно.
 */
export function monthGrid(y: number, m: number): CalendarDay[] {
  const first = new Date(Date.UTC(y, m, 1));
  const lead = (first.getUTCDay() + 6) % 7;
  const daysIn = new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
  const cells = Math.ceil((lead + daysIn) / 7) * 7;
  const out: CalendarDay[] = [];
  for (let i = 0; i < cells; i++) {
    const d = new Date(Date.UTC(y, m, 1 - lead + i));
    out.push({
      iso: isoOf(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()),
      day: d.getUTCDate(),
      outside: d.getUTCMonth() !== m,
      weekday: i % 7,
    });
  }
  return out;
}

/** День вне границ поля: ISO сравниваются как строки. */
export function outOfRange(iso: string, min?: string, max?: string): boolean {
  return Boolean((min && iso < min) || (max && iso > max));
}

/** «Mo Di Mi …» — на языке приложения, с понедельника. */
export function weekdayLabels(locale: string): string[] {
  const f = new Intl.DateTimeFormat(intlLocale(locale), { weekday: "short", timeZone: "UTC" });
  // 05.01.2026 — понедельник.
  return Array.from({ length: 7 }, (_, i) => f.format(new Date(Date.UTC(2026, 0, 5 + i))).replace(/\.$/, ""));
}

/** «Oktober 2026» — на языке приложения, в именительном падеже. */
export function monthTitle(locale: string, y: number, m: number): string {
  const name = new Intl.DateTimeFormat(intlLocale(locale), { month: "long", timeZone: "UTC" }).format(new Date(Date.UTC(y, m, 1)));
  return `${name.charAt(0).toLocaleUpperCase(locale)}${name.slice(1)} ${y}`;
}

/** «Jan Feb Mär …» — короткие имена месяцев для выбора месяца. */
export function monthLabels(locale: string): string[] {
  const f = new Intl.DateTimeFormat(intlLocale(locale), { month: "short", timeZone: "UTC" });
  return Array.from({ length: 12 }, (_, i) => {
    const s = f.format(new Date(Date.UTC(2026, i, 1))).replace(/\.$/, "");
    return `${s.charAt(0).toLocaleUpperCase(locale)}${s.slice(1)}`;
  });
}

/** Страница выбора года: 20 лет, выбранный год на своей странице. */
export const YEARS_PER_PAGE = 20;
export function yearPageStart(y: number): number {
  return Math.floor(y / YEARS_PER_PAGE) * YEARS_PER_PAGE;
}
