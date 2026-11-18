// «Ближайшие праздники» на дашборде «Сотрудники» (владелец 05.10: вместо списка
// отсутствий): праздники земли депо и дни рождения активных людей на 30 дней
// вперёд. Чистые функции: «сегодня» приходит снаружи, часов и базы здесь нет.
import { locationsOpenHref } from "@/lib/auth/scope";
import { intlLocale, weekdayShortOfDay } from "@/lib/i18n/datetime";
import { t, type Locale } from "@/lib/i18n/messages";
import { HOLIDAY_LABEL_KEY, holidaysBetween, type HolidayKey } from "@/lib/scheduling/holidays";
import { addDays } from "@/lib/tourenplanung/week";
import type { FederalState } from "@/types/database";

/** Дней вперёд от сегодня; сегодня и последний день окна включены. */
export const UPCOMING_DAYS = 30;

// «Все локации» (07.10): у частичного праздника — депо, где он (`holidayOrgs`, нет
// поля — во всех); у дня рождения — депо человека (`orgId`, только в общем режиме).
export type UpcomingEvent =
  | { kind: "holiday"; date: string; holiday: HolidayKey; holidayOrgs?: string[] }
  | { kind: "birthday"; date: string; employeeId: string; name: string; orgId?: string };

export type UpcomingBirthday = { id: string; name: string; birth_date: string | null; orgId?: string };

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
  return sortUpcoming([...out, ...birthdayEvents(birthdays, today, end)]);
}

/** Дни рождения в окне [today, end]; депо человека — только если оно задано. */
function birthdayEvents(birthdays: UpcomingBirthday[], today: string, end: string): UpcomingEvent[] {
  const out: UpcomingEvent[] = [];
  for (const b of birthdays) {
    const date = b.birth_date ? birthdayInWindow(b.birth_date, today, end) : null;
    if (date) out.push({ kind: "birthday", date, employeeId: b.id, name: b.name, ...(b.orgId ? { orgId: b.orgId } : {}) });
  }
  return out;
}

/** По дате; в один день праздник раньше дней рождения, дни рождения — по имени. */
function sortUpcoming(out: UpcomingEvent[]): UpcomingEvent[] {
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

/**
 * «Все локации»: окно по нескольким депо. Праздник каждого депо — по его земле
 * (`byOrg`); один и тот же праздник в один день — одной строкой, с перечнем депо,
 * если он не во всех `orgs` (правило «Свободных машин по дням»). `missing` — депо
 * без земли: у всех — прежний признак `stateMissing`, у части — их перечень
 * (`missingOrgs`), а праздники остальных показываем.
 */
export function upcomingAcrossDepots(
  byOrg: ReadonlyMap<string, ReadonlyMap<string, HolidayKey>>,
  orgs: readonly string[],
  missing: readonly string[],
  birthdays: UpcomingBirthday[],
  today: string,
  days = UPCOMING_DAYS,
): { events: UpcomingEvent[]; stateMissing: boolean; missingOrgs: string[] } {
  const end = addDays(today, days);
  const hits = new Map<string, { date: string; holiday: HolidayKey; orgs: string[] }>();
  for (const org of orgs) {
    for (const [date, holiday] of byOrg.get(org) ?? []) {
      if (date < today || date > end) continue;
      const k = `${date}|${holiday}`;
      const h = hits.get(k) ?? { date, holiday, orgs: [] };
      h.orgs.push(org);
      hits.set(k, h);
    }
  }
  const holidays: UpcomingEvent[] = [...hits.values()].map(({ date, holiday, orgs: hit }) =>
    hit.length === orgs.length ? { kind: "holiday", date, holiday } : { kind: "holiday", date, holiday, holidayOrgs: hit },
  );
  const stateMissing = orgs.length > 0 && orgs.every((o) => missing.includes(o));
  return {
    events: sortUpcoming([...holidays, ...birthdayEvents(birthdays, today, end)]),
    stateMissing,
    missingOrgs: stateMissing ? [] : orgs.filter((o) => missing.includes(o)),
  };
}

/**
 * Куда ведёт строка: праздник — никуда, день рождения — в карточку человека; в
 * «Все локации» — вход в его депо (`/locations/open`, обычной `<a>` — DashLink).
 */
export function upcomingLineHref(e: UpcomingEvent, all: boolean): string | undefined {
  if (e.kind !== "birthday") return undefined;
  const to = `/employees/${e.employeeId}`;
  return all && e.orgId ? locationsOpenHref(e.orgId, to) : to;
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
  return `${capDay(weekdayShortOfDay(iso, locale), locale)} ${f({ day: "numeric", month: "short" })}`;
}

/**
 * «Сб 3 окт. · Tag der Deutschen Einheit», «Чт 8 окт. · 🎂 Plesca». В «Все
 * локации» (`depotName`) — ещё депо: у дня рождения — человека (однофамильцы бывают
 * в каждом), у праздника не во всех депо — их перечень.
 */
export function upcomingLineText(e: UpcomingEvent, locale: Locale, depotName?: (orgId: string) => string): string {
  const label = e.kind === "holiday" ? t(locale, HOLIDAY_LABEL_KEY[e.holiday]) : `🎂 ${e.name}`;
  const orgs = !depotName ? [] : e.kind === "holiday" ? (e.holidayOrgs ?? []) : e.orgId ? [e.orgId] : [];
  const where = orgs.map((o) => depotName!(o)).filter(Boolean).join(", ");
  return [upcomingDate(e.date, locale), label, where].filter(Boolean).join(" · ");
}
