import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

/**
 * Гарды и порядок проверок читаем по исходнику: поднимать Supabase в unit-тесте
 * дороже, чем сверить, что вход в действие закрыт, а отказ не молчит. Тот же
 * приём, что в fines.guard.test.ts и briefing-templates.guard.test.ts.
 */
const src = readFileSync("src/lib/actions/fuel-invoices.ts", "utf8");

describe("fuel-invoices: гарды", () => {
  it("каждое действие начинается с требования права на запись в топливо", () => {
    for (const fn of ["previewInvoice", "importInvoice", "rollbackInvoice"]) {
      const body = src.slice(src.indexOf(`export async function ${fn}`));
      expect(body.slice(0, 400)).toContain("requireFuelEdit");
    }
  });

  it("не PDF — отказ до всякого разбора", () => {
    expect(src).toContain("sourceKindOf");
    expect(src).toContain("fuelStatementFormat");
  });

  it("счёт, не прошедший шлагбаум, не пишет ни одной строки", () => {
    // Расхождения уходят человеку, и после них функция возвращается.
    expect(src).toContain("InvoiceVerifyError");
    expect(src).toContain("issues");
  });

  it("корректировочный счёт и скан имеют свои коды отказа", () => {
    expect(src).toContain("CreditNoteError");
    expect(src).toContain("fuelInvoiceCreditNote");
    expect(src).toContain("NoTextLayerError");
    expect(src).toContain("fuelInvoiceNoTextLayer");
  });

  it("предупреждение о пересечении не обходится молча", () => {
    expect(src).toContain("confirmOverlap");
    expect(src).toContain("fuelInvoiceOverlapConfirm");
  });

  it("откат идёт через функцию 168, а не через delete из кода", () => {
    expect(src).toContain("delete_fuel_invoice");
    expect(src).not.toMatch(/from\("fuel_transactions"\)[\s\S]{0,80}\.delete\(/);
  });

  it("клиенту уходят только коды словаря, сырой текст БД — в лог сервера", () => {
    expect(src).toContain("console.error");
    expect(src).not.toMatch(/error:\s*\w+\.message/);
  });

  it("договорные цены счёт НЕ создаёт: цена лежит в самой заправке", () => {
    // Спек: у fuel_prices нет ссылки на документ, откат счёта их не убрал бы,
    // а исправленный счёт упёрся бы в fuel_prices_no_overlap (23P01).
    expect(src).not.toContain('from("fuel_prices")');
  });

  it("повторная загрузка того же счёта отклоняется по НОМЕРУ, не только по файлу", () => {
    expect(src).toContain("fuelStatementAlreadyLoaded");
    expect(src).toContain("23505");
  });

  it("размер файла проверяется до разбора", () => {
    expect(src).toContain("MAX_STATEMENT_BYTES");
  });

  it("счёт не перевешивает строку выписки: подтверждение пишет только doc_*", () => {
    // Строка остаётся на своём statement_id — иначе откат счёта унёс бы чужие
    // строки, а вернуть их нечем (168).
    const confirm = src.slice(src.indexOf("plan.confirmRows.slice"));
    const update = confirm.slice(0, confirm.indexOf(".eq(\"organization_id\""));
    expect(update).toContain("doc_statement_id");
    // Именно `statement_id:` без приставки `doc_` — его в подтверждении быть не должно.
    expect(update).not.toMatch(/(^|[^_])statement_id:/);
  });

  it("ноль новых строк для счёта — не отказ", () => {
    // Переизданный счёт с теми же заправками всё равно получает номер и итог,
    // поэтому запрет выписки сюда не переносим.
    expect(src).not.toContain("fuelStatementNothingNew");
  });
  it("итог и слагаемое пишет одна функция базы, не код (187)", () => {
    // Два запроса подряд оставляли щель: сбой второго откатом уносил итог вместе
    // со слагаемым первого счёта периода. А прямая запись в слагаемые позволяла
    // переписать «документные» суммы мимо журнала — у пользователя её больше нет.
    expect(src).toContain("apply_fuel_invoice_totals");
    expect(src).not.toContain('from("fuel_invoice_parts")');
    expect(src).not.toMatch(/from\("fuel_invoices"\)[\s\S]{0,80}\.(upsert|insert|update|delete)\(/);
    expect(src).not.toContain('rpc("recalc_fuel_invoice"');
  });

  it("сбой записи итога откатывает счёт целиком", () => {
    const apply = src.slice(src.indexOf('rpc("apply_fuel_invoice_totals"'));
    const branch = apply.slice(0, apply.indexOf("auditInvoice("));
    expect(branch).toContain("rollback(statementId)");
    expect(branch).toContain("fuelStatementRollbackFailed");
  });

  it("разобранные находки по строкам счёта называют число, а не «Ошибка» (187)", () => {
    const body = src.slice(src.indexOf("export async function rollbackInvoice"));
    expect(body).toContain("statement_has_reviewed_findings");
    expect(body).toContain("fuelInvoiceHasFindings");
  });
});
