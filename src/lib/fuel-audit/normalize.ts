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
  // HVO — парафиновый дизель (EN 15940), заливается в тот же бак: для расхода
  // это дизель. В счёте Hoyer печатается «HVO100 (DIN EN15940» (D944824).
  if (s.includes("diesel") || s.includes("hvo")) return "diesel";
  if (s.includes("adblue")) return "adblue";
  if (s.includes("strom") || s.includes("laden") || s.includes("kwh")) return "electric";
  if (s.includes("super") || s.includes("benzin") || s.includes("e10") || s.includes("e5")) return "petrol";
  return "other";
}

/** «31.08.2026 17:16» → «2026-08-31T17:16»; иначе null. Отвергает календарно неверные даты (31.02). */
export function parseLocalDateTime(raw: string): string | null {
  const m = raw.trim().match(/^(\d{1,2})\.(\d{1,2})\.(\d{4})\s+(\d{1,2}):(\d{2})$/);
  if (!m) return null;
  const [, d, mo, y, h, mi] = m;
  const day = +d,
    month = +mo,
    year = +y,
    hour = +h,
    minute = +mi;
  if (month < 1 || month > 12 || day < 1 || day > 31 || hour > 23 || minute > 59) return null;
  // Календарная проверка: Date.UTC переносит несуществующий день (31.02 → 03.03),
  // поэтому сверяем компоненты после round-trip — несовпадение значит дата не существует.
  const check = new Date(Date.UTC(year, month - 1, day));
  if (check.getUTCFullYear() !== year || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null;
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${y}-${pad(month)}-${pad(day)}T${pad(hour)}:${pad(minute)}`;
}

/**
 * Локальная минута в поясе → ISO UTC. Двухпроходный расчёт смещения (переход часов).
 * Несуществующий час (весенний перевод вперёд) или повторяющийся час (осенний перевод
 * назад) молча разрешается в одно из двух смещений — без предупреждения.
 */
export function localToUtcIso(local: string, tz: string): string {
  const [date, time] = local.split("T");
  const [y, m, d] = date.split("-").map(Number);
  const [h, mi] = time.split(":").map(Number);
  const guess = Date.UTC(y, m - 1, d, h, mi);
  let offset = tzOffsetMinutes(tz, new Date(guess));
  offset = tzOffsetMinutes(tz, new Date(guess - offset * 60000));
  return new Date(guess - offset * 60000).toISOString();
}

/** Предусловие: `liters` уже округлены через `roundCents` — иначе .toFixed(2) может
 *  дать ключ, расходящийся с generated-колонкой tx_key в БД (см. миграцию 151). */
export function txKey(provider: string, cardNumber: string, occurredLocal: string, liters: number): string {
  return `${provider}:${cardNumber}:${occurredLocal}:${liters.toFixed(2)}`;
}

/**
 * Округление до центов «половина от нуля» по ДЕСЯТИЧНОМУ ТЕКСТУ значения, а не через
 * Math.round(x*100)/100 — тот даёт 1.00 для 1.005 из-за двоичного представления числа
 * (1.005 хранится как 1.00499999999999989…). Строковое число (JS toString() всегда даёт
 * кратчайшее представление, читающееся обратно в то же double) разбирается по цифрам,
 * поэтому 1.005 → 1.01 честно. Принимает десятичную запятую и пробелы; для нечислового
 * или бесконечного значения возвращает null.
 */
export function roundCents(value: number | string): number | null {
  let str: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    str = value.toString();
  } else {
    str = value.trim().replace(/\s/g, "").replace(",", ".");
  }
  const m = str.match(/^(-?)(\d+)(?:\.(\d+))?$/);
  if (!m) return null;
  const [, sign, intPart, fracPart = ""] = m;
  const fracPadded = (fracPart + "000").slice(0, 3);
  const cents = Number(intPart) * 100 + Number(fracPadded.slice(0, 2));
  const roundUp = Number(fracPadded[2]) >= 5;
  const totalCents = cents + (roundUp ? 1 : 0);
  const result = totalCents / 100;
  return sign === "-" && result !== 0 ? -result : result;
}
