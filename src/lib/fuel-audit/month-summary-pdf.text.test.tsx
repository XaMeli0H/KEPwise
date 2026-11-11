// @vitest-environment node
// PDF итога месяца: что именно печатается. Текст из сжатого PDF не прочитать, поэтому `Text`
// подменён обёрткой, которая записывает свои строки и рисует настоящий `Text` дальше.
import React from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { tFormat } from "@/lib/i18n/messages";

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
const { pdfInput, person } = await import("./month-summary-pdf.fixtures");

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
});
