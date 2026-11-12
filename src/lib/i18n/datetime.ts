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

// Календарный день (YYYY-MM-DD) → «Mo 28» / «пн 28» для подписей графиков. Строка —
// уже готовый день, не «сейчас»: разбираем в UTC, без часового пояса.
export function formatWeekdayDay(dayIso: string, locale = "de"): string {
  const d = new Date(`${dayIso}T12:00:00Z`);
  if (Number.isNaN(d.getTime())) return dayIso;
  const f = (o: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(intlLocale(locale), { timeZone: "UTC", ...o }).format(d);
  return `${f({ weekday: "short" }).replace(/\.$/, "")} ${f({ day: "numeric" }).replace(/\.$/, "")}`;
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
