// Форматирование дат/времени в часовом поясе компании. БД хранит timestamptz (UTC),
// показываем в выбранном поясе (по умолчанию Europe/Berlin).

export const DEFAULT_TIMEZONE = "Europe/Berlin";

// Европейские часовые пояса для выбора в настройках (метки — крупные города).
export const EUROPE_TIMEZONES: { value: string; label: string }[] = [
  { value: "Europe/London", label: "London" },
  { value: "Europe/Lisbon", label: "Lissabon" },
  { value: "Europe/Berlin", label: "Berlin" },
  { value: "Europe/Paris", label: "Paris" },
  { value: "Europe/Madrid", label: "Madrid" },
  { value: "Europe/Rome", label: "Rom" },
  { value: "Europe/Amsterdam", label: "Amsterdam" },
  { value: "Europe/Warsaw", label: "Warschau" },
  { value: "Europe/Vienna", label: "Wien" },
  { value: "Europe/Prague", label: "Prag" },
  { value: "Europe/Athens", label: "Athen" },
  { value: "Europe/Bucharest", label: "Bukarest" },
  { value: "Europe/Helsinki", label: "Helsinki" },
  { value: "Europe/Kyiv", label: "Kyjiw" },
  { value: "Europe/Istanbul", label: "Istanbul" },
  { value: "Europe/Moscow", label: "Moskau" },
];

function tzOr(tz?: string | null): string {
  return tz && tz.trim() ? tz : DEFAULT_TIMEZONE;
}

/**
 * Локаль приложения → тег для Intl. Отличается ровно одним: `en` у Intl это
 * американский английский, то есть 09/14/2026 — месяц впереди дня. Наш рынок
 * европейский, англоязычный пользователь тут читает 14/09/2026, и перепутанные
 * день с месяцем в сроках документов стоят дорого. Остальные пять локалей
 * совпадают со своими тегами.
 *
 * Для `t(locale, key)` по-прежнему нужен наш собственный код локали — этот тег
 * только для Intl и `toLocale*`.
 */
export function intlLocale(locale: string): string {
  return locale === "en" ? "en-GB" : locale;
}

// Текущее смещение пояса от UTC в минутах (учитывает летнее время).
export function tzOffsetMinutes(tz: string, at: Date = new Date()): number {
  const p = new Intl.DateTimeFormat("en-US", {
    timeZone: tz,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  })
    .formatToParts(at)
    .reduce((acc, x) => {
      acc[x.type] = x.value;
      return acc;
    }, {} as Record<string, string>);
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second);
  return Math.round((asUtc - at.getTime()) / 60000);
}

// Метка смещения: «UTC+2», «UTC+1».
export function tzOffsetLabel(tz: string, at: Date = new Date()): string {
  const m = tzOffsetMinutes(tz, at);
  const sign = m >= 0 ? "+" : "-";
  const h = Math.floor(Math.abs(m) / 60);
  const mm = Math.abs(m) % 60;
  return `UTC${sign}${h}${mm ? ":" + String(mm).padStart(2, "0") : ""}`;
}

// Города поясов по локалям. В Intl нет API локализованных exemplar-городов,
// поэтому небольшая статическая карта; label в EUROPE_TIMEZONES (de) — фолбэк.
const TZ_CITY_NAMES: Record<string, Record<string, string>> = {
  "Europe/London": { ru: "Лондон", ro: "Londra", en: "London", tr: "Londra", pl: "Londyn" },
  "Europe/Lisbon": { ru: "Лиссабон", ro: "Lisabona", en: "Lisbon", tr: "Lizbon", pl: "Lizbona" },
  "Europe/Berlin": { ru: "Берлин", ro: "Berlin", en: "Berlin", tr: "Berlin", pl: "Berlin" },
  "Europe/Paris": { ru: "Париж", ro: "Paris", en: "Paris", tr: "Paris", pl: "Paryż" },
  "Europe/Madrid": { ru: "Мадрид", ro: "Madrid", en: "Madrid", tr: "Madrid", pl: "Madryt" },
  "Europe/Rome": { ru: "Рим", ro: "Roma", en: "Rome", tr: "Roma", pl: "Rzym" },
  "Europe/Amsterdam": { ru: "Амстердам", ro: "Amsterdam", en: "Amsterdam", tr: "Amsterdam", pl: "Amsterdam" },
  "Europe/Warsaw": { ru: "Варшава", ro: "Varșovia", en: "Warsaw", tr: "Varşova", pl: "Warszawa" },
  "Europe/Vienna": { ru: "Вена", ro: "Viena", en: "Vienna", tr: "Viyana", pl: "Wiedeń" },
  "Europe/Prague": { ru: "Прага", ro: "Praga", en: "Prague", tr: "Prag", pl: "Praga" },
  "Europe/Athens": { ru: "Афины", ro: "Atena", en: "Athens", tr: "Atina", pl: "Ateny" },
  "Europe/Bucharest": { ru: "Бухарест", ro: "București", en: "Bucharest", tr: "Bükreş", pl: "Bukareszt" },
  "Europe/Helsinki": { ru: "Хельсинки", ro: "Helsinki", en: "Helsinki", tr: "Helsinki", pl: "Helsinki" },
  "Europe/Kyiv": { ru: "Киев", ro: "Kiev", en: "Kyiv", tr: "Kiev", pl: "Kijów" },
  "Europe/Istanbul": { ru: "Стамбул", ro: "Istanbul", en: "Istanbul", tr: "İstanbul", pl: "Stambuł" },
  "Europe/Moscow": { ru: "Москва", ro: "Moscova", en: "Moscow", tr: "Moskova", pl: "Moskwa" },
};

// Европейские пояса с меткой смещения в начале, отсортированные по смещению.
export function europeTimezoneOptions(at: Date = new Date(), locale = "de"): {
  value: string;
  label: string;
}[] {
  return EUROPE_TIMEZONES.map((z) => ({
    value: z.value,
    label: `${tzOffsetLabel(z.value, at)} · ${TZ_CITY_NAMES[z.value]?.[locale] ?? z.label}`,
    offset: tzOffsetMinutes(z.value, at),
  }))
    .sort((a, b) => a.offset - b.offset)
    .map(({ value, label }) => ({ value, label }));
}

// Дата + время: «28.06.2026, 14:30» в часовом поясе компании.
export function formatDateTime(iso: string | null | undefined, tz?: string | null, locale = "de"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: tzOr(tz),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

// Только время: «14:30» в часовом поясе компании.
export function formatTime(iso: string | null | undefined, tz?: string | null, locale = "de"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: tzOr(tz),
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

// Короткие дата и время без года: «28.06., 14:30» — для плотных списков (статистика).
export function formatShortDateTime(iso: string | null | undefined, tz?: string | null, locale = "de"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: tzOr(tz),
    day: "2-digit",
    month: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

// ── Короткие дни недели: свой справочник, не Intl ───────────────────────────
// Движки пишут один и тот же язык по-разному. Сервер (Node, ICU 78) даёт русский день «сб»,
// Safari и приложение для iPhone — «Сб»; у немецкого в связке с датой расходится запятая
// («So., 15. Nov.» ↔ «So. 15. Nov.»), у английского — «Sept» ↔ «Sep» (сверено 17.11.2026 по
// шести языкам; Chrome совпадает с сервером). В разметке, которую сервер отдал, а браузер
// оживляет, такая разница — ошибка гидрации: React выбрасывает серверную разметку и рисует
// страницу заново. Так было на /kepgeo в русском интерфейсе на iPhone.
//
// Справочник — ровно то, что сервер пишет сегодня: на экране ничего не меняется, а расходиться
// больше нечему. Новый код берёт день недели только отсюда; сторож —
// src/lib/qa/intl-weekday.test.ts.
const WEEKDAYS_SHORT: Record<string, readonly string[]> = {
  // С воскресенья, как Date#getUTCDay.
  de: ["So", "Mo", "Di", "Mi", "Do", "Fr", "Sa"],
  ru: ["вс", "пн", "вт", "ср", "чт", "пт", "сб"],
  ro: ["dum.", "lun.", "mar.", "mie.", "joi", "vin.", "sâm."],
  en: ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"],
  tr: ["Paz", "Pzt", "Sal", "Çar", "Per", "Cum", "Cmt"],
  pl: ["niedz.", "pon.", "wt.", "śr.", "czw.", "pt.", "sob."],
};

/** Короткий день недели по номеру: 0 — воскресенье … 6 — суббота (7 — тоже воскресенье). */
export function weekdayShortName(day: number, locale = "de"): string {
  const names = WEEKDAYS_SHORT[locale.slice(0, 2)] ?? WEEKDAYS_SHORT.de;
  return names[((Math.trunc(day) % 7) + 7) % 7];
}

/** Короткий день недели календарного дня `YYYY-MM-DD` (день уже готовый, пояс не нужен). */
export function weekdayShortOfDay(dayIso: string, locale = "de"): string {
  const d = new Date(`${dayIso.slice(0, 10)}T12:00:00Z`);
  return Number.isNaN(d.getTime()) ? "" : weekdayShortName(d.getUTCDay(), locale);
}

/** Короткий день недели момента `at` в часовом поясе компании. */
export function weekdayShortAt(at: Date, tz?: string | null, locale = "de"): string {
  return Number.isNaN(at.getTime()) ? "" : weekdayShortOfDay(dateIn(at.toISOString(), tz), locale);
}

// Календарный день (YYYY-MM-DD) → «Mo 28» / «пн 28» для подписей графиков. Строка —
// уже готовый день, не «сейчас»: разбираем в UTC, без часового пояса.
export function formatWeekdayDay(dayIso: string, locale = "de"): string {
  const d = new Date(`${dayIso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayIso;
  const day = new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "UTC", day: "numeric" }).format(d);
  return `${weekdayShortName(d.getUTCDay(), locale).replace(/\.$/, "")} ${day.replace(/\.$/, "")}`;
}

// Форматтер дат по поясу — один на пояс: `new Intl.DateTimeFormat` дорог, а `dateIn`
// зовут тысячами в пересчётах (аудит топлива, лист машин).
const dateInFormats = new Map<string, Intl.DateTimeFormat>();

// Дата (YYYY-MM-DD) момента `iso` в часовом поясе компании — для сравнения с date-колонками.
export function dateIn(iso: string, tz?: string | null): string {
  const zone = tzOr(tz);
  let f = dateInFormats.get(zone);
  if (!f) {
    f = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    });
    dateInFormats.set(zone, f);
  }
  return f.format(new Date(iso));
}

// Только дата: «28.06.2026» в часовом поясе компании.
export function formatDate(iso: string | null | undefined, tz?: string | null, locale = "de"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(intlLocale(locale), {
    timeZone: tzOr(tz),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

// Сегодняшняя дата (YYYY-MM-DD) в часовом поясе компании — для значений по умолчанию в формах.
export function todayIn(tz?: string | null, now: Date = new Date()): string {
  // en-CA даёт формат YYYY-MM-DD. `now` передают только тесты и фоновые проходы,
  // которым нужен конкретный момент, — в приложении это всегда «сейчас».
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tzOr(tz),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(now);
}

// Число с фиксированными десятичными в формате локали («12,5» для de/ru/pl/ro/tr,
// «12.5» для en). Локаль передаём явно — иначе SSR/CSR разойдутся (hydration).
export function formatNumber(n: number, locale = "de", digits = 0): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  }).format(n);
}

// Дни отпуска в формате локали: целые — без запятой («24»), дробные — не больше
// двух знаков («8,33» в de/ru/pl/ro/tr, «8.33» в en). Пропорциональный отпуск
// (§ 5 BUrlG) даёт дробные дни, и сырое `String(8.333…)` с точкой в немецкой
// карточке читается как «восемь тысяч» (ночной аудит 27.09, S1-M2).
export function formatDays(n: number, locale = "de"): string {
  return new Intl.NumberFormat(intlLocale(locale), {
    minimumFractionDigits: 0,
    maximumFractionDigits: 2,
  }).format(n);
}
