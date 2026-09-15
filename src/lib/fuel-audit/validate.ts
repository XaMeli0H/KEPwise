// src/lib/fuel-audit/validate.ts — проверка ввода цен, итогов счёта и id для действий аудита топлива.
// Без I/O: разбор чисел по десятичному тексту, а не через Math.round(x*10000)/10000 на double.
import { roundCents } from "./normalize";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Верхняя граница цены за литр/кВт·ч: всё выше — опечатка (лишний ноль), а не цена. */
export const NET_PRICE_MAX = 20;
/** numeric(10, 2) у итогов счёта: 8 цифр до запятой. */
const MONEY_LIMIT = 100_000_000;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/** Календарная дата «YYYY-MM-DD», которая существует (не 2026-02-30). */
export function isIsoDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const d = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === value;
}

/**
 * Нетто-цена за единицу: больше 0, не больше 20, не больше 4 знаков после запятой (numeric(8, 4)).
 * Лишние знаки не округляем молча, а отвергаем: цена из счёта переписывается как есть, и пятый
 * знак — признак ошибки ввода. Принимает число (из формы) и текст с запятой. Иначе — null.
 */
export function parseNetPrice(value: unknown): number | null {
  let str: string;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    str = value.toString(); // кратчайшее представление: 1.2345 → «1.2345», 1e-7 → не пройдёт
  } else if (typeof value === "string") {
    str = value.trim().replace(/\s/g, "").replace(",", ".");
  } else {
    return null;
  }
  const m = str.match(/^(\d+)(?:\.(\d{1,4}))?$/);
  if (!m) return null;
  const n = Number(m[2] ? `${m[1]}.${m[2]}` : m[1]);
  if (!(n > 0) || n > NET_PRICE_MAX) return null;
  return n;
}

/** Сумма счёта: не меньше 0, до центов «половина от нуля» (roundCents). Иначе — null. */
export function parseMoney(value: unknown): number | null {
  if (typeof value !== "number" && typeof value !== "string") return null;
  const n = roundCents(value);
  if (n === null || n < 0 || n >= MONEY_LIMIT) return null;
  return n;
}
