// src/lib/fuel-audit/providers/hoyer-invoice-verify.test.ts
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { INVOICE_FIXTURE } from "./__fixtures__/path";
import { readInvoiceTextPages } from "./hoyer-invoice-text";
import { buildInvoiceDoc, type InvoiceDoc } from "./hoyer-invoice-doc";
import { verifyInvoiceDoc } from "./hoyer-invoice-verify";

const load = async (): Promise<InvoiceDoc> =>
  buildInvoiceDoc(await readInvoiceTextPages(readFileSync(INVOICE_FIXTURE)));
/** Глубокая копия структуры с bigint: JSON её не умеет. */
const clone = (d: InvoiceDoc): InvoiceDoc => structuredClone(d);

describe("verifyInvoiceDoc", () => {
  it("целый счёт проходит все пять уровней", async () => {
    expect(verifyInvoiceDoc(await load())).toEqual([]);
  });

  it("уровень 1: сдвиг количества ловится по правдоподобию строки", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].liters += 1_000_000n;
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 1)).toBe(true);
  });

  it("уровень 1: расхождение в ОДИН цент — не ошибка (kaufmännische Rundung)", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].net += 10_000n; // ровно цент
    expect(verifyInvoiceDoc(d).some((i) => i.level === 1)).toBe(false);
  });

  it("уровень 2: сдвиг на цент ловится подытогом блока", async () => {
    const d = clone(await load());
    d.blocks[0].rows[0].gross += 10_000n;
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 2)).toBe(true);
  });

  it("уровень 2: потерянная строка", async () => {
    const d = clone(await load());
    d.blocks[0].rows.splice(1, 1);
    expect(verifyInvoiceDoc(d).some((i) => i.level === 2)).toBe(true);
  });

  it("уровень 3: потерянный блок ломает перенос страницы", async () => {
    const d = clone(await load());
    d.blocks.splice(1, 1);
    expect(verifyInvoiceDoc(d).some((i) => i.level === 3)).toBe(true);
  });

  it("уровень 4: литры сверяются ПО КАЖДОЙ товарной группе", async () => {
    const d = clone(await load());
    d.groups[1].liters += 1_000_000n; // AdBlue
    const issues = verifyInvoiceDoc(d);
    expect(issues.some((i) => i.level === 4 && i.where.includes("ADBLUE"))).toBe(true);
  });

  it("уровень 4: сборы входят в итог документа, но не в литры", async () => {
    const d = clone(await load());
    d.blocks[2].fees = [];
    expect(verifyInvoiceDoc(d).some((i) => i.level === 4)).toBe(true);
  });

  it("уровень 5: НДС от нетто документа", async () => {
    const d = clone(await load());
    d.totals.vat = 99_990_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.level === 5)).toBe(true);
  });

  it("итог нетто: допуск два цента, больше — ошибка", async () => {
    const ok = clone(await load());
    ok.totals.net! += 20_000n;
    expect(verifyInvoiceDoc(ok).some((i) => i.level === 4 && i.code === "totalNet")).toBe(false);
    const bad = clone(await load());
    bad.totals.net! += 30_000n;
    expect(verifyInvoiceDoc(bad).some((i) => i.code === "totalNet")).toBe(true);
  });

  it("итог брутто: допуска нет вовсе", async () => {
    const d = clone(await load());
    d.totals.gross! += 10_000n;
    expect(verifyInvoiceDoc(d).some((i) => i.code === "totalGross")).toBe(true);
  });

  it("нет итогов вовсе — это тоже расхождение, а не «всё хорошо»", async () => {
    const d = clone(await load());
    d.totals = { net: null, vat: null, gross: null };
    expect(verifyInvoiceDoc(d).length).toBeGreaterThan(0);
  });
});
