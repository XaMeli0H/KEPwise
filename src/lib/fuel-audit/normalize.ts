// Нормализация строки выписки: продукт, время, ключ.
//
// Ключ заправки строится по ЛОКАЛЬНОЙ строке даты из файла, а не по timestamptz:
// смена пояса организации не должна задваивать повторный импорт (спек, решение 21).
// Формула ключа должна совпадать с generated-колонкой tx_key в миграции 151 —
// поэтому литры печатаются как numeric(8,2)::text, с двумя знаками.
import { tzOffsetMinutes } from "@/lib/i18n/datetime";
import type { FuelProduct } from "@/types/database";

export function normalizeProduct(raw: string): FuelProduct {
  const s = raw.trim().toLowerCase();
  if (s.includes("diesel")) return "diesel";
  if (s.includes("adblue")) return "adblue";
  if (s.includes("strom") || s.includes("laden") || s.includes("kwh")) return "electric";
  if (s.includes("super") || s.includes("benzin") || s.includes("e10") || s.includes("e5")) return "petrol";
  return "other";
}

/** «31.08.2026 17:16» → «2026-08-31T17:16»; иначе null. */
export function parseLocalDateTime(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, d, mo, y, h, mi] = m;
  const day = +d,
    month = +mo,
    hour = +h,
    minute = +mi;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

/** Локальная минута в поясе → ISO UTC. Двухпроходный расчёт смещения (переход часов). */
export function localToUtcIso(local: string, tz: string): string {
  const [date, time] = local.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let offset = tzOffsetMinutes(tz, new Date(guess));
  offset = tzOffsetMinutes(tz, new Date(guess - offset * 60000));
  return new Date(guess - offset * 60000).toISOString();
}

export function txKey(provider: string, cardNumber: string, occurredLocal: string, liters: number): string {
  return `${provider}:${cardNumber}:${occurredLocal}:${liters.toFixed(2)}`;
}
