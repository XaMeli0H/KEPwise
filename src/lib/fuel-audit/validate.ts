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

/**
 * Разделители — разрядные, а не дробные? Больше одной группы («1.234.567») — однозначно да.
 * Одна группа («1.234», «12,345») — тоже да: суммы счёта с тремя знаками после запятой не
 * бывает, а прочитать «1.234» как 1,23 € значит потерять множитель 1000 молча, прямо в той
 * сверке, ради которой экран и сделан. Ведущий ноль («0,005») группой не бывает — там дробь.
 */
function groupsOnly(s: string, sep: "," | "."): boolean {
  const parts = s.split(sep);
  if (!/^[1-9]\d{0,2}$/.test(parts[0])) return false;
  return parts.slice(1).every((p) => /^\d{3}$/.test(p));
}

/**
 * Текст суммы → число. ОДИН разбор на всё приложение: формы (клиент и server action) и
 * текстовые ячейки выписки провайдера (`providers/hoyer.ts`). Раньше форма считала сама и на
 * немецком «1.234,56» отдавала NaN, а «1.234» превращала в 1,23 €; адаптер Hoyer на том же
 * «1.234,56» в текстовой ячейке давал `bad_amount`, и строка уезжала в ошибки.
 * Немецкий ввод: точка — разряды, запятая — дробь; английский — наоборот. Решает последний
 * разделитель, одиночная группа из трёх цифр — разряды (см. groupsOnly).
 *
 * ЧИСЛОВУЮ ячейку сюда не отдают: «100.005» как число — это дробь до тысячных, а как
 * текст — «сто тысяч пять» по правилу групп. Числа идут через `roundCents` напрямую.
 */
export function parseAmountText(raw: string): number | null {
  // Пробелы (в т.ч. неразрывные из копипаста) и апостроф-разделитель убираем до разбора.
  const s = raw.replace(/[\s   ']/g, "");
  if (!/^\d[\d.,]*$/.test(s)) return null;
  const lastDot = s.lastIndexOf(".");
  const lastComma = s.lastIndexOf(",");
  if (lastDot >= 0 && lastComma >= 0) {
    // Оба знака: последний — дробный, все остальные разрядные.
    return lastComma > lastDot
      ? roundCents(s.replace(/\./g, "").replace(",", "."))
      : roundCents(s.replace(/,/g, ""));
  }
  if (lastComma >= 0) return roundCents(groupsOnly(s, ",") ? s.replace(/,/g, "") : s.replace(",", "."));
  if (lastDot >= 0) return roundCents(groupsOnly(s, ".") ? s.replace(/\./g, "") : s);
  return roundCents(s);
}

/** Сумма счёта: не меньше 0, до центов «половина от нуля» (roundCents). Иначе — null. */
export function parseMoney(value: unknown): number | null {
  const n =
    typeof value === "string" ? parseAmountText(value) : typeof value === "number" ? roundCents(value) : null;
  if (n === null || n < 0 || n >= MONEY_LIMIT) return null;
  return n;
}

/**
 * Итог счёта: строго больше нуля. Нулевой итог не отличить от «счёт ещё не внесён», а
 * расхождение он покажет размером во весь период — то есть соврёт ровно там, где экран
 * должен ловить чужую ошибку (решение ревью 25).
 */
export function parseInvoiceTotal(value: unknown): number | null {
  const n = parseMoney(value);
  return n === null || n <= 0 ? null : n;
}
