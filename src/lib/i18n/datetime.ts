// Форматирование дат/времени в часовом поясе компании. БД хранит timestamptz (UTC),
// показываем в выбранном поясе (по умолчанию Europe/Berlin).

export const DEFAULT_TIMEZONE = "Europe/Berlin";

// Европейские часовые пояса для выбора в настройках (метки — крупные города).
export const EUROPE_TIMEZONES: { value: string; label: string }[] = [
  { value: "Europe/Berlin", label: "Berlin / Amsterdam / Madrid / Wien (MEZ)" },
  { value: "Europe/London", label: "London / Lissabon (WEZ)" },
  { value: "Europe/Lisbon", label: "Lissabon (WEZ)" },
  { value: "Europe/Paris", label: "Paris" },
  { value: "Europe/Rome", label: "Rom" },
  { value: "Europe/Warsaw", label: "Warschau (MEZ)" },
  { value: "Europe/Prague", label: "Prag" },
  { value: "Europe/Vienna", label: "Wien" },
  { value: "Europe/Athens", label: "Athen (OEZ)" },
  { value: "Europe/Bucharest", label: "Bukarest (OEZ)" },
  { value: "Europe/Helsinki", label: "Helsinki (OEZ)" },
  { value: "Europe/Kyiv", label: "Kyjiw (OEZ)" },
  { value: "Europe/Istanbul", label: "Istanbul (TRT)" },
  { value: "Europe/Moscow", label: "Moskau (MSK)" },
];

function tzOr(tz?: string | null): string {
  return tz && tz.trim() ? tz : DEFAULT_TIMEZONE;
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
