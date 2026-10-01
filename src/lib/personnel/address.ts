// Разбор адреса одной строкой на улицу / PLZ / Ort — двойник SQL-функции
// `public.split_address_line` (миграция 215). Алгоритм повторён один в один,
// тест-строки общие (./address-cases.ts): старые адреса переносит SQL, файл
// импорта со старой колонкой «Adresse» — этот код, и один адрес не должен
// разобраться в двух местах по-разному.
//
// Правило строгое: строка разобрана, только если улица непуста, PLZ — ровно
// 5 цифр по границе (допустим префикс «D-»), в Ort нет цифр. Иначе вся строка
// идёт в улицу, PLZ и Ort пустые — человек поправит сам.
//
// Классы символов — явные ASCII, как POSIX `[[:space:]]` в Postgres, а не JS `\s`
// (тот ловит и Unicode-пробелы). Неразрывные пробелы U+00A0 / U+202F (Word,
// Excel) обе стороны сначала превращают в обычный пробел.

const SP = " \\t\\n\\v\\f\\r";

const NBSP = /[\u00a0\u202f]/g;
const NEWLINE_RUN = new RegExp(`[${SP},]*[\\r\\n]+[${SP},]*`, "g");
const LINE = new RegExp(`^(.+)[${SP},]+(D-)?([0-9]{5})[${SP}]+(.+)$`, "s");
const TRAILING_SEP = new RegExp(`[${SP},]+$`);

/** Postgres `btrim(text)` без второго аргумента режет только пробел (U+0020). */
function btrim(s: string): string {
  return s.replace(/^ +| +$/g, "");
}

export function splitAddressLine(raw: string): {
  street: string;
  postalCode: string;
  city: string;
  parsed: boolean;
} {
  const line = btrim((raw ?? "").replace(NBSP, " ").replace(NEWLINE_RUN, ", "));
  const m = LINE.exec(line);
  if (m) {
    const street = m[1].replace(TRAILING_SEP, "");
    const city = btrim(m[4]).replace(TRAILING_SEP, "");
    if (street !== "" && city !== "" && !/[0-9]/.test(city)) {
      return { street, postalCode: m[3], city, parsed: true };
    }
  }
  return { street: line, postalCode: "", city: "", parsed: false };
}

/** Немецкий PLZ — ровно пять цифр. Для зарубежных адресов это подсказка, не блок. */
export function isGermanPostalCode(v: string): boolean {
  return /^[0-9]{5}$/.test(v);
}
