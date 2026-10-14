/** Рабочие дни пн–пт с учётом праздников. Даты — ISO `YYYY-MM-DD`, считаем в UTC без часовых поясов. */

function toUtc(date: string): Date {
  const [y, m, d] = date.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d));
}

function toIso(d: Date): string {
  return d.toISOString().slice(0, 10);
}

export function isWorkingDay(date: string, holidays: ReadonlyMap<string, unknown>): boolean {
  const dow = toUtc(date).getUTCDay();
  return dow !== 0 && dow !== 6 && !holidays.has(date);
}

/** Дата через n рабочих дней после `date` (сама `date` не считается). n <= 0 возвращает `date`. */
export function addWorkingDays(date: string, n: number, holidays: ReadonlyMap<string, unknown>): string {
  const d = toUtc(date);
  let left = n;
  while (left > 0) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isWorkingDay(toIso(d), holidays)) left -= 1;
  }
  return toIso(d);
}

/** Сколько рабочих дней в (from, to]; 0 если to <= from. */
export function workingDaysBetween(from: string, to: string, holidays: ReadonlyMap<string, unknown>): number {
  if (to <= from) return 0;
  const d = toUtc(from);
  let count = 0;
  while (toIso(d) < to) {
    d.setUTCDate(d.getUTCDate() + 1);
    if (isWorkingDay(toIso(d), holidays)) count += 1;
  }
  return count;
}
