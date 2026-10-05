// Отсутствия для дашборда «Сотрудники»: дни по месяцам для графика.
// Чистые функции: «сегодня» приходит снаружи, часов и базы здесь нет.
import type { AbsenceKind } from "@/lib/personnel/absence-history";
import { workdaysInclusive, type VacationWeek } from "@/lib/scheduling/vacation";
import { addDays } from "@/lib/tourenplanung/week";
import { clipDays, type TrendMonth } from "./months";

export type AbsenceRow = {
  employee_id: string;
  kind: AbsenceKind;
  starts_on: string;
  ends_on: string | null; // null — больничный ещё не закрыт
};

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
