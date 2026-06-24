// src/lib/reminders/birthday.ts
// Чистая логика «скоро день рождения». Сравнение по месяцу/дню, год-агностично,
// с учётом перехода через границу года. 29 февраля в невисокосный год нормализуется
// на 1 марта (поведение Date.UTC).

function parseYmd(iso: string): { y: number; m: number; d: number } | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(iso);
  if (!match) return null;
  return { y: Number(match[1]), m: Number(match[2]), d: Number(match[3]) };
}

/** До дня рождения осталось 0..windowDays дней (включая сегодня). */
export function isBirthdaySoon(
  birthDate: string | null | undefined,
  today: string,
  windowDays = 7,
): boolean {
  if (!birthDate) return false;
  const b = parseYmd(birthDate);
  const t = parseYmd(today);
  if (!b || !t) return false;

  const todayMs = Date.UTC(t.y, t.m - 1, t.d);
  for (const year of [t.y, t.y + 1]) {
    const occ = Date.UTC(year, b.m - 1, b.d);
    const diff = Math.round((occ - todayMs) / 86_400_000);
    if (diff >= 0 && diff <= windowDays) return true;
  }
  return false;
}

/** Возраст, исполняющийся в ближайший ДР (для подписи «исполняется N»). Может быть null. */
export function turningAge(birthDate: string | null | undefined, today: string): number | null {
  if (!birthDate) return null;
  const b = parseYmd(birthDate);
  const t = parseYmd(today);
  if (!b || !t) return null;
  const birthdayPassedThisYear =
    t.m > b.m || (t.m === b.m && t.d > b.d);
  const nextBirthdayYear = birthdayPassedThisYear ? t.y + 1 : t.y;
  return nextBirthdayYear - b.y;
}
