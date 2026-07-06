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

// Европейские пояса с меткой смещения в начале, отсортированные по смещению.
export function europeTimezoneOptions(at: Date = new Date()): {
  value: string;
  label: string;
}[] {
  return EUROPE_TIMEZONES.map((z) => ({
    value: z.value,
    label: `${tzOffsetLabel(z.value, at)} · ${z.label}`,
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
  return new Intl.DateTimeFormat(locale, {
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
  return new Intl.DateTimeFormat(locale, {
    timeZone: tzOr(tz),
    hour: "2-digit",
    minute: "2-digit",
  }).format(d);
}

// Дата (YYYY-MM-DD) момента `iso` в часовом поясе компании — для сравнения с date-колонками.
export function dateIn(iso: string, tz?: string | null): string {
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tzOr(tz),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date(iso));
}

// Только дата: «28.06.2026» в часовом поясе компании.
export function formatDate(iso: string | null | undefined, tz?: string | null, locale = "de"): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat(locale, {
    timeZone: tzOr(tz),
    day: "2-digit",
    month: "2-digit",
    year: "numeric",
  }).format(d);
}

// Сегодняшняя дата (YYYY-MM-DD) в часовом поясе компании — для значений по умолчанию в формах.
export function todayIn(tz?: string | null): string {
  // en-CA даёт формат YYYY-MM-DD.
  return new Intl.DateTimeFormat("en-CA", {
    timeZone: tzOr(tz),
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(new Date());
}
