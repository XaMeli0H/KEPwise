// src/lib/fuel-audit/money.ts — точные деньги счёта: целые числа, не double.
//
// Счёт сводят в ноль до цента, поэтому плавающей точки здесь нет вовсе.
// Все величины хранятся как целое в масштабе 10^6 («микро»): литры с двумя
// знаками, цена с четырьмя и суммы с двумя укладываются без потерь, а
// произведение литров на цену (6 знаков) считается точно.
export const MICRO = 1_000_000n;

/**
 * Немецкая запись числа → микро. Запятая — дробь, точка — разряды: «11.119,84»
 * это 11 119,84, а не 11,119. Мусор возвращает null, а НЕ ноль: ноль в деньгах
 * читается как «бесплатно» и молча попадает в сумму столбца.
 */
export function parseDe(text: string): bigint | null {
  const t = text.trim().replace(/\s/g, "");
  if (!t) return null;
  const m = /^(\d{1,3}(?:\.\d{3})*|\d+)(?:,(\d{1,6}))?$/.exec(t);
  if (!m) return null;
  const whole = m[1].replace(/\./g, "");
  const frac = (m[2] ?? "").padEnd(6, "0");
  return BigInt(whole) * MICRO + BigInt(frac);
}

/** Округление до центов, половина от нуля (kaufmännisch, симметрично для обоих знаков). */
export function toCents(v: bigint): bigint {
  const step = 10_000n;
  const isNegative = v < 0n;
  const abs = isNegative ? -v : v;
  const rounded = ((abs + step / 2n) / step) * step;
  return isNegative ? -rounded : rounded;
}

/** Произведение двух величин масштаба 10^6 остаётся в том же масштабе. */
export function mulMicro(a: bigint, b: bigint): bigint {
  return (a * b) / MICRO;
}

/** Округление и форматирование: общая логика для fmtDe и microToDbNumber. */
function roundAndFormat(v: bigint, dec: number, separator: string): string {
  const div = 10n ** BigInt(6 - dec);
  const isNegative = v < 0n;
  const abs = isNegative ? -v : v;
  const r = (abs + div / 2n) / div;
  const s = r.toString().padStart(dec + 1, "0");
  const formatted = `${s.slice(0, -dec)}${separator}${s.slice(-dec)}`;
  return isNegative ? `-${formatted}` : formatted;
}

/** Печать по-немецки: для текста отказа и отладки, не для экрана. */
export function fmtDe(v: bigint, dec = 2): string {
  return roundAndFormat(v, dec, ",");
}

/**
 * Значение для колонки `numeric` — СТРОКОЙ. Через число оно прошло бы double,
 * и цена 1,9134 могла бы записаться как 1.9133999999.
 */
export function microToDbNumber(v: bigint, dec: 2 | 4): string {
  return roundAndFormat(v, dec, ".");
}
