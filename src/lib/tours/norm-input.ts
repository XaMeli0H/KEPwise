// Число нормы километров из поля ввода: общий разбор для таблицы туров и нормы курьеров без тура.

/** Потолок нормы — тот же, что в CHECK миграций 159 и 286: круг развозного дня. */
export const MAX_KM_NORM = 2000;

/**
 * Норма из поля. Пусто (null, пустая строка, одни пробелы) — пропуск, а не
 * ноль: ноль километров у живого тура невозможен, и схема его не принимает.
 * Пробелы и точки разрядов («1 240», «1.240») убираем — так число вводят.
 */
export function parseKmNorm(value: unknown): number | null | "skip" {
  if (value === null || value === undefined) return "skip";
  if (typeof value === "number") {
    return Number.isInteger(value) && value > 0 && value <= MAX_KM_NORM ? value : null;
  }
  if (typeof value !== "string") return null;
  const s = value.replace(/[\s.  ']/g, "");
  if (s === "") return "skip";
  if (!/^\d{1,4}$/.test(s)) return null;
  const n = Number(s);
  return n > 0 && n <= MAX_KM_NORM ? n : null;
}
