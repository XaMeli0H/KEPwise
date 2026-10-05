// «Ближайшие праздники» на дашборде «Сотрудники» (владелец 05.10: вместо списка
// отсутствий): праздники земли депо и дни рождения активных людей на 30 дней
// вперёд. Чистые функции: «сегодня» приходит снаружи, часов и базы здесь нет.
import { intlLocale } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import { HOLIDAY_LABEL_KEY, holidaysBetween, type HolidayKey } from "@/lib/scheduling/holidays";
import { addDays } from "@/lib/tourenplanung/week";
import type { FederalState } from "@/types/database";

/** Дней вперёд от сегодня; сегодня и последний день окна включены. */
export const UPCOMING_DAYS = 30;

export type UpcomingEvent =
  | { kind: "holiday"; date: string; holiday: HolidayKey }
  | { kind: "birthday"; date: string; employeeId: string; name: string };

export type UpcomingBirthday = { id: string; name: string; birth_date: string | null };

/** Ближайшая дата дня рождения в окне [from, to] или null; год-агностично, 29.02 → 01.03. */
export function birthdayInWindow(birthDate: string, from: string, to: string): string | null {
  const m = /^\d{4}-(\d{2})-(\d{2})$/.exec(birthDate);
  if (!m) return null;
  const y = Number(from.slice(0, 4));
  // Окно может перейти через Новый год — смотрим этот и следующий год.
  for (const year of [y, y + 1]) {
    const iso = new Date(Date.UTC(year, Number(m[1]) - 1, Number(m[2]))).toISOString().slice(0, 10);
    if (iso >= from && iso <= to) return iso;
  }
  return null;
}

/**
 * Праздники и дни рождения в окне «сегодня … +days». По дате; в один день
 * праздник раньше дней рождения, дни рождения — по имени.
 */
export function upcomingEvents(
  holidays: ReadonlyMap<string, HolidayKey>,
  birthdays: UpcomingBirthday[],
  today: string,
  days = UPCOMING_DAYS,
): UpcomingEvent[] {
  const end = addDays(today, days);
  const out: UpcomingEvent[] = [];
  for (const [date, holiday] of holidays) {
    if (date >= today && date <= end) out.push({ kind: "holiday", date, holiday });
  }
  for (const b of birthdays) {
    const date = b.birth_date ? birthdayInWindow(b.birth_date, today, end) : null;
    if (date) out.push({ kind: "birthday", date, employeeId: b.id, name: b.name });
  }
  const rank = (e: UpcomingEvent) => (e.kind === "holiday" ? 0 : 1);
  const name = (e: UpcomingEvent) => (e.kind === "birthday" ? e.name : "");
  return out.sort((a, b) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : rank(a) - rank(b) || name(a).localeCompare(name(b)),
  );
}

/**
 * Окно для земли депо. Без земли праздников не знаем — дни рождения всё равно
 * показываем, а `stateMissing` просит блок сказать, почему праздников нет.
 */
export function upcomingForState(
  state: FederalState | null,
  birthdays: UpcomingBirthday[],
  today: string,
  days = UPCOMING_DAYS,
): { events: UpcomingEvent[]; stateMissing: boolean } {
  const year = Number(today.slice(0, 4));
  // Окно в 30 дней из декабря уходит в январь — нужен и следующий год.
  const holidays = holidaysBetween(year, year + 1, state);
  return { events: upcomingEvents(holidays, birthdays, today, days), stateMissing: state === null };
}

/** «пн» → «Пн», «Sa.» → «Sa»: начало строки, точка сокращения лишняя. */
function capDay(s: string, locale: string): string {
  const v = s.replace(/\.$/, "");
  return v.charAt(0).toLocaleUpperCase(intlLocale(locale)) + v.slice(1);
}

/** «Сб 3 окт.», «Sa 3. Okt.»: день недели, число, месяц; дата без сдвига пояса. */
export function upcomingDate(iso: string, locale: Locale): string {
  const d = new Date(`${iso}T12:00:00Z`);
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "UTC", ...o }).format(d);
  return `${capDay(f({ weekday: "short" }), locale)} ${f({ day: "numeric", month: "short" })}`;
}

/** «Сб 3 окт. · Tag der Deutschen Einheit», «Чт 8 окт. · 🎂 Plesca». */
export function upcomingLineText(e: UpcomingEvent, locale: Locale): string {
  const label = e.kind === "holiday" ? t(locale, HOLIDAY_LABEL_KEY[e.holiday]) : `🎂 ${e.name}`;
  return `${upcomingDate(e.date, locale)} · ${label}`;
}
