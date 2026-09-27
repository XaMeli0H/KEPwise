import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { isDocPriced, lineNet } from "./line-net";
import { withNeighbourHalves } from "./findings-server";

describe("lineNet — одно «нетто строки» на все экраны (ночной аудит 27.09, M4)", () => {
  it("строку подтвердил счёт — деньги документа, даже без договорной цены", () => {
    expect(lineNet({ net_amount: null, doc_statement_id: "inv", doc_net_amount: 91.94 })).toBe(91.94);
    expect(lineNet({ net_amount: 91.9, doc_statement_id: "inv", doc_net_amount: 91.94 })).toBe(91.94);
    expect(isDocPriced({ net_amount: null, doc_statement_id: "inv", doc_net_amount: 1 })).toBe(true);
  });
  it("без счёта — договорная цена; нет и её — null («без цены», а не ноль)", () => {
    expect(lineNet({ net_amount: 12.5 })).toBe(12.5);
    expect(lineNet({ net_amount: null, doc_statement_id: null, doc_net_amount: null })).toBeNull();
  });

  it("список, карточка заправки, карточка карты, выгрузка и «Динамика» считают через lineNet", () => {
    for (const f of [
      "src/components/fuel-audit/transaction-list.tsx",
      "src/app/(app)/fuel/transactions/[id]/page.tsx",
      "src/app/(app)/cards/registry/[id]/page.tsx",
      "src/lib/fuel-audit/export-rows.ts",
      "src/lib/fuel-audit/analytics-query.ts",
      "src/lib/fuel-audit/totals.ts",
    ]) {
      const src = readFileSync(f, "utf8");
      expect(src, f).toContain("lineNet(");
      expect(src, f).not.toMatch(/formatNumber\(\w+\.net_amount/);
    }
  });
});

describe("withNeighbourHalves — пересчёт задевает соседние половины (M6)", () => {
  it("к каждой половине — соседние с обеих сторон, через границу месяца и года", () => {
    expect(withNeighbourHalves(["2026-09-H1"])).toEqual(["2026-08-H2", "2026-09-H1", "2026-09-H2"]);
    expect(withNeighbourHalves(["2026-12-H2"])).toEqual(["2026-12-H1", "2026-12-H2", "2027-01-H1"]);
    expect(withNeighbourHalves(["2026-01-H1"])).toEqual(["2025-12-H2", "2026-01-H1", "2026-01-H2"]);
  });
  it("мусор отсеивается, пустой вход — пустой выход (пересчитывать нечего)", () => {
    expect(withNeighbourHalves(["bad"])).toEqual([]);
    expect(withNeighbourHalves([])).toEqual([]);
  });
  it("импорт, откат, аннулирование и привязка зовут пересчёт с соседями", () => {
    for (const f of ["src/lib/actions/fuel-statements.ts", "src/lib/actions/fuel-transactions.ts", "src/lib/actions/fuel-invoices.ts"]) {
      expect(readFileSync(f, "utf8"), f).toContain("withNeighbourHalves(");
    }
  });
});

describe("итог из PDF руками не правится (M5)", () => {
  it("сервер отказывает, форма — только чтение", () => {
    const prices = readFileSync("src/lib/actions/fuel-prices.ts", "utf8");
    const save = prices.slice(prices.indexOf("export async function saveInvoice"), prices.indexOf("export async function clearInvoice"));
    expect(save).toMatch(/source === "invoice_pdf"[\s\S]{0,200}"fuelInvoiceSaveIsDoc"/);
    const form = readFileSync("src/components/fuel-audit/invoice-form.tsx", "utf8");
    expect(form).toMatch(/if \(fromDoc\) \{[\s\S]{0,200}return \(/);
  });
  it("действие плана счёта передаёт source и номер прежнего итога (M2)", () => {
    const inv = readFileSync("src/lib/actions/fuel-invoices.ts", "utf8");
    expect(inv).toContain("existingInvoiceForPlan(invoice.data)");
  });
});
