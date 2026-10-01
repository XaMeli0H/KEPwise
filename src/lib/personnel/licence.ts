// Чистая логика водительского удостоверения: категории и страна выдачи.
// Без I/O — те же правила нужны и карточке сотрудника, и импорту из файла.
//
// Само удостоверение как документ (файл и срок действия) живёт отдельно, в
// `employee_documents` с типом `drivers_license`. Здесь — только то, чего там
// нет: ЧТО человеку разрешено водить и ГДЕ права выданы.

/**
 * Категории по директиве 2006/126/EG — единые для всего ЕС.
 * Порядок канонический: мотоциклы, легковые, грузовые, автобусы, прочее.
 * Он же определяет порядок вывода, чтобы одна и та же связка всегда выглядела
 * одинаково, независимо от того, как её вводили.
 */
export const LICENCE_CATEGORIES = [
  "AM", "A1", "A2", "A",
  "B", "BE",
  "C1", "C1E", "C", "CE",
  "D1", "D1E", "D", "DE",
  "L", "T",
] as const;

export type LicenceCategory = (typeof LICENCE_CATEGORIES)[number];

const ORDER = new Map<string, number>(LICENCE_CATEGORIES.map((c, i) => [c, i]));

/**
 * Разбор строки категорий. Разделитель любой: кадровик копирует значение из
 * письма или со скана, и там встречаются запятые, слэши, точки с запятой.
 *
 * Неизвестное молча отбрасывается: «B1» в Германии не выдаётся, а кириллическая
 * «Х» — след копирования. Записывать такое в карточку хуже, чем не записать:
 * по категориям решают, можно ли посадить человека за конкретный фургон.
 */
export function parseLicenceCategories(raw: string): LicenceCategory[] {
  const found = new Set<string>();
  for (const part of raw.split(/[^A-Za-z0-9]+/)) {
    if (!part) continue;
    const up = part.toUpperCase();
    if (ORDER.has(up)) found.add(up);
  }
  return [...found].sort((a, b) => ORDER.get(a)! - ORDER.get(b)!) as LicenceCategory[];
}

/** Обратная сборка — то, что видит человек и что уходит в файл выгрузки. */
export function formatLicenceCategories(list: readonly string[]): string {
  return list.join(", ");
}

/**
 * Страна выдачи хранится кодом ISO 3166-1 alpha-2: две заглавные буквы.
 *
 * Обрезки до двух букв здесь НЕТ намеренно. С ней «Rumänien» из кадрового файла
 * превращался бы в «RU» — Россию, а «Österreich» в «ST»: значение выглядит
 * правдоподобно и молча неверно. Пусть лучше не пройдёт проверку — тогда это
 * видно в предпросмотре импорта и браузер не пустит форму.
 */
export function normalizeLicenceCountry(raw: string): string {
  return raw.replace(/[^A-Za-z]/g, "").toUpperCase();
}

/**
 * Белого списка стран намеренно нет. Водитель может приехать откуда угодно, и
 * перечень «знакомых нам» стран однажды не даст завести человека — а ошибка эта
 * вылезет в пятницу вечером, когда его надо ставить на тур.
 */
export function isValidLicenceCountry(value: string): boolean {
  if (!value) return true;
  return /^[A-Z]{2}$/.test(value);
}

/**
 * Код страны или `null`, если распознать не удалось.
 *
 * Нужен там, где значение приходит из кадрового файла: человек пишет страну на
 * своём языке («Rumänien», «Польша»), а хранится она кодом ISO. Угадывать по
 * названию нельзя — обрезка до двух букв даёт «RU» вместо «RO», — но и ронять
 * из-за этого всю строку сотрудника неправильно: остальные поля верны.
 *
 * Поэтому: код — пишем, непонятное — не пишем и просим дозаполнить в карточке.
 */
export function licenceCountryCode(raw: string): string | null {
  const code = normalizeLicenceCountry(raw ?? "");
  return isValidLicenceCountry(code) && code ? code : null;
}

/**
 * Название страны по коду ISO на языке интерфейса («RO» → «Rumänien»), для
 * показа гражданства (215). Неизвестный код или среда без Intl — сам код.
 */
export function countryName(code: string, locale: string): string {
  try {
    return new Intl.DisplayNames([locale], { type: "region" }).of(code) ?? code;
  } catch {
    return code;
  }
}
