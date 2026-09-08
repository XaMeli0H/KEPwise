// src/lib/personnel/celebrations.ts — что сегодня празднуем: день рождения и
// годовщину работы в компании.
//
// Показываем ТОЛЬКО факт дня рождения: ни года, ни возраста. Возраст — та часть
// даты рождения, из-за которой у людей и возникают возражения; сам праздник
// возражений не вызывает.
//
// Без I/O: «сегодня» передаёт вызывающий, чтобы страница и тест смотрели на один
// и тот же день.

/** Сегодняшняя дата «YYYY-MM-DD» в часовом поясе компании. */
export function todayIso(timezone: string | null, now = new Date()): string {
  // en-CA форматирует как ISO — «YYYY-MM-DD», без разбора частей вручную.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone || "Europe/Berlin",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

const isLeapYear = (year: number) =>
  (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;

/**
 * День рождения в этот день? `today` — полная дата «YYYY-MM-DD»: год нужен,
 * чтобы решить судьбу рождённых 29 февраля, и берётся он из переданного дня, а
 * не из системных часов — иначе тест жил бы до ближайшего високосного года.
 *
 * Рождённых 29 февраля в обычный год поздравляем 28-го: иначе человек оставался
 * бы без поздравления три года из четырёх.
 */
export function isBirthdayOn(birthDate: string | null | undefined, today: string): boolean {
  if (!birthDate) return false;
  const own = birthDate.match(/^\d{4}-(\d{2}-\d{2})$/);
  const now = today.match(/^(\d{4})-(\d{2}-\d{2})$/);
  if (!own || !now) return false;
  if (own[1] === now[2]) return true;
  if (own[1] !== "02-29" || now[2] !== "02-28") return false;
  return !isLeapYear(Number(now[1]));
}

export type BirthdayPerson = { id: string; full_name: string; birth_date: string | null };

/**
 * Сколько лет человек в компании, если годовщина именно сегодня. Иначе `null`.
 * Ноль лет не празднуем: это день приёма на работу, а не годовщина.
 *
 * Стаж, в отличие от возраста, показывать можно и нужно — это факт работы, а не
 * личная черта, и повод для благодарности.
 */
export function anniversaryYears(
  employedSince: string | null | undefined,
  today: string,
): number | null {
  if (!employedSince || !isBirthdayOn(employedSince, today)) return null;
  const years = Number(today.slice(0, 4)) - Number(employedSince.slice(0, 4));
  return years >= 1 ? years : null;
}

export type TenurePerson = { id: string; full_name: string; employed_since: string | null };

/** Кто отмечает годовщину сегодня, вместе с числом лет. */
export function anniversaryPeople<T extends TenurePerson>(
  people: T[],
  today: string,
): { person: T; years: number }[] {
  return people
    .map((person) => ({ person, years: anniversaryYears(person.employed_since, today) }))
    .filter((x): x is { person: T; years: number } => x.years !== null);
}

/**
 * «5 лет», «1 год», «12 lat» — числительное со словом по правилам языка.
 * Общего механизма склонений в словаре нет, а здесь без него не обойтись:
 * «5 год» читается как ошибка, а не как мелочь.
 */
export function yearsLabel(n: number, locale: string): string {
  switch (locale) {
    case "ru":
    case "pl": {
      const ten = n % 10;
      const hundred = n % 100;
      const forms =
        locale === "ru" ? ["год", "года", "лет"] : ["rok", "lata", "lat"];
      if (ten === 1 && hundred !== 11) return `${n} ${forms[0]}`;
      if (ten >= 2 && ten <= 4 && (hundred < 12 || hundred > 14)) return `${n} ${forms[1]}`;
      return `${n} ${forms[2]}`;
    }
    case "de":
      return `${n} ${n === 1 ? "Jahr" : "Jahre"}`;
    case "ro":
      // В румынском с 20 числительное требует предлога: «20 de ani».
      return `${n} ${n === 1 ? "an" : n % 100 >= 20 || n % 100 === 0 ? "de ani" : "ani"}`;
    case "tr":
      // В турецком после числительного множественного числа не бывает.
      return `${n} yıl`;
    default:
      return `${n} ${n === 1 ? "year" : "years"}`;
  }
}

/** Кто празднует в этот день — в том же порядке, в каком пришёл список. */
export function birthdayPeople<T extends BirthdayPerson>(people: T[], today: string): T[] {
  return people.filter((p) => isBirthdayOn(p.birth_date, today));
}
