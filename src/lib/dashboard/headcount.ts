// Численность по месяцам «по списку программы», а не по договору: так
// «сейчас N» совпадает с плиткой «всего». Чистая функция, часов и БД нет.
import type { TrendMonth } from "./months";

export type StaffRow = {
  employed_since: string | null;
  internship_started_on: string | null;
  created_on: string; // created_at в поясе фирмы, "YYYY-MM-DD"
  archived_on: string | null;
};

/**
 * Вход в список — самая ранняя из дат: договор, начало практики, заведение
 * карточки. Не цепочка `??`: дата договора может быть в будущем, а человек в
 * списке программы уже с момента заведения карточки — иначе «сейчас» разойдётся
 * с плиткой «всего».
 */
const entryOf = (r: StaffRow) =>
  [r.employed_since, r.internship_started_on, r.created_on].reduce<string>(
    (min, d) => (d !== null && d < min ? d : min),
    r.created_on,
  );

/**
 * Значение на конец каждого месяца. До первого входа — null (а не 0): новая
 * фирма с импортом вчера не должна рисовать «0 человек» за прошлый год.
 */
export function headcountSeries(
  rows: StaffRow[],
  months: TrendMonth[],
): { values: (number | null)[]; dataStart: string | null } {
  const entries = rows.map(entryOf);
  // ISO-строки сравниваются лексикографически как даты
  const first = entries.reduce<string | null>((min, e) => (min === null || e < min ? e : min), null);
  const dataStart = first === null ? null : first.slice(0, 7);

  const values = months.map((m) => {
    if (dataStart === null || m.month < dataStart) return null;
    let n = 0;
    rows.forEach((r, i) => {
      // Дата ухода без архива не считается: человек ещё в списке, значит и в точке.
      if (entries[i] <= m.end && (r.archived_on === null || r.archived_on > m.end)) n++;
    });
    return n;
  });
  return { values, dataStart };
}
