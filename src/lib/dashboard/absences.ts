// Отсутствия для дашборда «Сотрудники»: дни по месяцам и список «Нет на неделе».
// Чистые функции: «сегодня» приходит снаружи, часов и базы здесь нет.
import { formatWeekdayDay, intlLocale } from "@/lib/i18n/datetime";
import { tFormat, type Locale } from "@/lib/i18n/messages";
import type { AbsenceKind } from "@/lib/personnel/absence-history";
import { workdaysInclusive, type VacationWeek } from "@/lib/scheduling/vacation";
import { dayShort } from "@/lib/tourenplanung/format";
import { addDays } from "@/lib/tourenplanung/week";
import { clipDays, type TrendMonth } from "./months";

export type AbsenceRow = {
  employee_id: string;
  kind: AbsenceKind;
  starts_on: string;
  ends_on: string | null; // null — больничный ещё не закрыт
};

export type WeekLine = {
  employeeId: string;
  name: string;
  kind: AbsenceKind | "birthday";
  from: string;
  to: string;
  /**
   * Отсутствие идёт дальше окна (больничный открыт или конец позже +7 дней):
   * строка пишет «с Пн 5», а не «Пн 5–Пн 12» — иначе читалось бы «вернётся
   * через неделю» (QA 05.10).
   */
  openEnd: boolean;
};

/** Дней вперёд от сегодня: пятница видит до следующей пятницы. */
const WEEK_AHEAD_DAYS = 7;

/**
 * Рабочие дни отсутствий по месяцам. Единица одна для всех видов, включая
 * больничный (решение спека): вопрос дашборда — «сколько рабочих дней людей
 * не было». «Прочее» = без сохранения + прочее.
 */
export function absenceSeries(
  rows: AbsenceRow[],
  months: TrendMonth[],
  week: VacationWeek,
  holidays: ReadonlySet<string>,
): { vacation: number[]; sick: number[]; other: number[] } {
  const out = {
    vacation: months.map(() => 0),
    sick: months.map(() => 0),
    other: months.map(() => 0),
  };
  for (const r of rows) {
    const bucket = r.kind === "vacation" ? out.vacation : r.kind === "sick" ? out.sick : out.other;
    months.forEach((m, i) => {
      // Открытый конец у clipDays = конец месяца, у текущего это today.
      const clipped = clipDays(r.starts_on, r.ends_on, m);
      if (clipped) bucket[i] += workdaysInclusive(clipped[0], clipped[1], week, holidays);
    });
  }
  return out;
}

/**
 * Отсутствие человека в архиве — только до дня архива: день архива и всё после
 * не считаются (как у численности: в месяце человек есть, пока archived_on > конца
 * месяца). Иначе открытый больничный уволенного прибавлял бы дни каждый месяц
 * после ухода (QA 05.10). `archivedOn` — дата архива в поясе фирмы по людям в архиве.
 */
export function clipAtArchive(rows: AbsenceRow[], archivedOn: ReadonlyMap<string, string>): AbsenceRow[] {
  const out: AbsenceRow[] = [];
  for (const r of rows) {
    const archived = archivedOn.get(r.employee_id);
    if (!archived) {
      out.push(r);
      continue;
    }
    const lastDay = addDays(archived, -1);
    if (r.starts_on > lastDay) continue;
    out.push(r.ends_on !== null && r.ends_on <= lastDay ? r : { ...r, ends_on: lastDay });
  }
  return out;
}

/** Ближайшая дата дня рождения в окне [from, to] или null; год-агностично, 29.02 → 01.03. */
function birthdayInWindow(birthDate: string, from: string, to: string): string | null {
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

/** Кто отсутствует в окне «сегодня … +7 дней»; прошедшее не показываем. */
export function weekAbsences(
  rows: AbsenceRow[],
  names: Map<string, string>,
  birthdays: { id: string; name: string; birth_date: string | null }[],
  today: string,
): WeekLine[] {
  const end = addDays(today, WEEK_AHEAD_DAYS);
  const window = { start: today, end };
  const lines: WeekLine[] = [];
  for (const r of rows) {
    // Имени нет — человека нет в активном списке (архив): строку не показываем.
    const name = names.get(r.employee_id);
    if (!name) continue;
    const clipped = clipDays(r.starts_on, r.ends_on, window);
    if (clipped) {
      const openEnd = r.ends_on === null || r.ends_on > end;
      lines.push({ employeeId: r.employee_id, name, kind: r.kind, from: clipped[0], to: clipped[1], openEnd });
    }
  }
  for (const b of birthdays) {
    const date = b.birth_date ? birthdayInWindow(b.birth_date, today, end) : null;
    if (date) lines.push({ employeeId: b.id, name: b.name, kind: "birthday", from: date, to: date, openEnd: false });
  }
  return lines.sort((a, b) => (a.from < b.from ? -1 : a.from > b.from ? 1 : a.name.localeCompare(b.name)));
}

/** «пн» → «Пн», «Mo.» → «Mo»: начало строки, точка сокращения лишняя. */
function capDay(s: string, locale: string): string {
  const v = s.replace(/\.$/, "");
  return v.charAt(0).toLocaleUpperCase(intlLocale(locale)) + v.slice(1);
}

/**
 * Дни строки «Нет на неделе»: «Ср–Пт». Окно — восемь дней (сегодня … +7), и
 * день недели сегодняшнего дня встречается в нём дважды: такой день пишем с
 * числом («Пн 12»), иначе отпуск со следующего понедельника читался бы как
 * «сегодня» (прогон 05.10). `openEnd` — отсутствие идёт дальше окна: «с Пн 5».
 */
export function weekLineDays(from: string, to: string, today: string, locale: Locale, openEnd = false): string {
  // Идёт дальше окна — только начало, с числом: «с Пн 5», «с Чт 8».
  if (openEnd) return tFormat(locale, "dashWeekSince", { day: capDay(formatWeekdayDay(from, locale), locale) });
  const repeated = new Set([today, addDays(today, WEEK_AHEAD_DAYS)]);
  const day = (d: string) => capDay(repeated.has(d) ? formatWeekdayDay(d, locale) : dayShort(d, locale), locale);
  return from === to ? day(from) : `${day(from)}–${day(to)}`;
}
