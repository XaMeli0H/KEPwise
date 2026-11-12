// @vitest-environment node
// PDF итога месяца: что именно печатается. Текст из сжатого PDF не прочитать, поэтому `Text`
// подменён обёрткой, которая записывает свои строки и рисует настоящий `Text` дальше.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { t, tFormat } from "@/lib/i18n/messages";

const printed: string[] = [];

vi.mock("@react-pdf/renderer", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@react-pdf/renderer")>();
  const flat = (c: unknown): string => (Array.isArray(c) ? c.map(flat).join("") : typeof c === "string" || typeof c === "number" ? String(c) : "");
  const Text = (props: React.PropsWithChildren<import("@react-pdf/renderer").TextProps>) => {
    printed.push(flat(props.children));
    return React.createElement(actual.Text, props);
  };
  return { ...actual, Text };
});

const { renderMonthSummaryPdf } = await import("./month-summary-pdf");
const { pdfInput, person, pageCount } = await import("./month-summary-pdf.fixtures");

beforeEach(() => { printed.length = 0; });

describe("PDF итога: печатаемый текст", () => {
  it("«≈» не печатается нигде: ни в словах словаря, ни в примечании, ни в комментариях и именах", async () => {
    await renderMonthSummaryPdf(pdfInput({
      locale: "ru", note: "Расход ≈ 12 л сверх нормы", estimateEur: 18.75, overLiters: 20, fleetEstimated: true,
      people: [person({ title: "Иван ≈ Петров", comments: ["≈ две заправки"] })],
    }));
    const all = printed.join("\n");
    expect(all).toContain("Расход ~ 12 л сверх нормы");
    expect(all).toContain("Иван ~ Петров");
    expect(all).toContain("~ две заправки");
    expect(all).not.toContain("≈");
  }, 60000);

  it("заправки нарушений без цены: «из них без цены: N» под суммой нарушений; нет — строки нет", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", violationUnpricedFills: 2 }));
    expect(printed).toContain(tFormat("ru", "fuelSumViolUnpriced", { n: "2" }));
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru" }));
    expect(printed.some((x) => x.startsWith(tFormat("ru", "fuelSumViolUnpriced", { n: "" }).trim()))).toBe(false);
  }, 60000);

  it("месяц без заправок: одна строка, ни денег, ни блока людей", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", liveFills: 0, violations: 0 }));
    expect(printed).toContain(t("ru", "fuelSumNoFills"));
    // Плитка денег с подсказкой «из чего сумма» не печатается (подпись «Потрачено» есть и в таблице месяцев).
    expect(printed.some((x) => x.startsWith(t("ru", "fuelSumSpentHint")))).toBe(false);
    expect(printed).not.toContain(t("ru", "fuelSumNoViol"));
    expect(printed).not.toContain(t("ru", "fuelSumPeopleTitle"));
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru" }));
    expect(printed).not.toContain(t("ru", "fuelSumNoFills"));
  }, 60000);

  it("расход парка без медианы: строка вместо прочерка и без подсказки про группы", async () => {
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", median: null, noConsumption: 2 }));
    expect(printed).toContain(tFormat("ru", "fuelSumNoConsumption", { n: "2" }));
    expect(printed.some((x) => x.startsWith("Медиана группы"))).toBe(false);
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", median: null, noConsumption: 0 }));
    expect(printed).toContain(t("ru", "fuelSumFleetNoData"));
  }, 60000);

  it("срок возражения: по дню подписи в поясе фирмы — «до …» или «истёк …»", async () => {
    // Подпись 02.11 (в 23:30 по Берлину), срок 20.11 — не вышел.
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", objectionDeadline: "2026-11-20" }));
    expect(printed).toContain(tFormat("ru", "fuelSumObjection", { date: "20.11.2026" }));
    printed.length = 0;
    // Подпись 21.11 — срок прошёл.
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", objectionDeadline: "2026-11-20", signedAt: "2026-11-21T10:00:00.000Z" }));
    expect(printed).toContain(tFormat("ru", "fuelSumObjectionExpired", { date: "20.11.2026" }));
    expect(printed).not.toContain(tFormat("ru", "fuelSumObjection", { date: "20.11.2026" }));
  }, 60000);

  it("шапка и подвал: «KEPwise», название раздела, название итога, месяц, фирма, «стр. X из Y», оговорка о закрытии", async () => {
    const input = pdfInput({ locale: "ru" });
    await renderMonthSummaryPdf(input);
    expect(printed).toContain("KEPwise");
    expect(printed).toContain(t("ru", "fileNameFuelAudit"));
    expect(printed).toContain(t("ru", "fuelSumTitle"));
    expect(printed).toContain(input.monthLabel);
    expect(printed).toContain(`KEPwise · ${t("ru", "fuelSumTitle")} · ${input.monthLabel} · ${input.companyName}`);
    // «Стр. X из Y» считается при вёрстке (render-узел); словарь для него — `rptPageOf`, он есть во всех локалях.
    expect(t("ru", "rptPageOf")).not.toBe("rptPageOf");
    expect(printed).toContain(t("ru", "fuelSumPdfFooter"));
  }, 60000);

  it("оговорка «действителен на момент закрытия» печатается ровно один раз — и в обычном месяце, и без заправок", async () => {
    const sentence = t("ru", "fuelSumPdfFooter");
    await renderMonthSummaryPdf(pdfInput({ locale: "ru" }));
    expect(printed.filter((x) => x === sentence)).toHaveLength(1);
    printed.length = 0;
    await renderMonthSummaryPdf(pdfInput({ locale: "ru", liveFills: 0, violations: 0 }));
    expect(printed.filter((x) => x === sentence)).toHaveLength(1);
  }, 60000);

  it("человек с 40 длинными комментариями: каждый напечатан, страниц больше одной", async () => {
    const comments = Array.from({ length: 40 }, (_, i) => `Комментарий номер ${i + 1}: ${"объяснение водителя по заправке ".repeat(4)}`.trim());
    const buf = await renderMonthSummaryPdf(pdfInput({ locale: "ru", people: [person({ title: "Иван Петров", comments })] }));
    for (const c of comments) expect(printed).toContain(tFormat("ru", "fuelSumComment", { text: c }));
    expect(pageCount(buf)).toBeGreaterThan(1);
  }, 60000);
});
