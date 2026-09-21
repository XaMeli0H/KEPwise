// Списки колонок — строки для PostgREST, и забытая колонка приходит не ошибкой,
// а `undefined` в объекте: экран молча показывает пустоту там, где в базе есть
// значение. Типы этого не ловят (строка запроса для них просто строка), поэтому
// состав колонок сторожит текстовый тест.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const src = readFileSync("src/lib/fuel-audit/query.ts", "utf8");
const block = (name: string) => {
  const at = src.indexOf(`const ${name} =`);
  expect(at, `в query.ts нет ${name}`).toBeGreaterThan(-1);
  return src.slice(at, src.indexOf(";", at));
};

describe("колонки журнала выписок", () => {
  it("журнал знает вид источника и номер счёта — иначе экран не отличит счёт", () => {
    // У счёта и выписки разные откат, срок хранения и подпись строки.
    const columns = block("STATEMENT_COLUMNS");
    for (const col of ["source_kind", "invoice_no", "invoice_date", "doc_period_from", "doc_period_to"]) {
      expect(columns, `нет колонки ${col}`).toContain(col);
    }
  });
});

describe("колонки заправок", () => {
  it("итоги периода получают деньги документа", () => {
    // Без doc_* `summarize` считал бы строку счёта по договорным ценам, и период,
    // проверенный счётом до цента, не сошёлся бы.
    const columns = block("TX_COLUMNS");
    for (const col of ["doc_statement_id", "doc_net_amount", "doc_gross_amount"]) {
      expect(columns, `нет колонки ${col}`).toContain(col);
    }
  });
});
