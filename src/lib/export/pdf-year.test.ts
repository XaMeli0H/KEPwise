import { describe, expect, it } from "vitest";
import { exportInline, keepInPdfYear, overlapsPdfYear, pdfYearEnd, pdfYearStart } from "./format";

describe("exportInline — «Открыть» (02.11)", () => {
  it("только PDF и только с view=1", () => {
    expect(exportInline(new URLSearchParams("format=pdf&view=1"), "pdf")).toBe(true);
    expect(exportInline(new URLSearchParams("format=pdf"), "pdf")).toBe(false);
    expect(exportInline(new URLSearchParams("view=1"), "xlsx")).toBe(false);
  });
});

describe("PDF за текущий год (решение владельца 02.10, /qa 02.10)", () => {
  const today = "2027-01-05";

  it("границы года", () => {
    expect(pdfYearStart(today)).toBe("2027-01-01");
    expect(pdfYearEnd(today)).toBe("2027-12-31");
  });

  it("событие: внутри года до сегодня — да; прошлый год и будущее — нет", () => {
    expect(keepInPdfYear("2027-01-02", today)).toBe(true);
    expect(keepInPdfYear("2026-12-20", today)).toBe(false);
    expect(keepInPdfYear("2027-03-01", today)).toBe(false);
  });

  it("незакрытая декабрьская жалоба в январе остаётся", () => {
    expect(keepInPdfYear("2026-12-20", today, true)).toBe(true);
  });

  it("отпуск через Новый год и план на год вперёд входят, следующий год — нет", () => {
    expect(overlapsPdfYear("2026-12-28", "2027-01-03", today)).toBe(true);
    expect(overlapsPdfYear("2027-08-01", "2027-08-14", today)).toBe(true);
    expect(overlapsPdfYear("2028-01-02", "2028-01-10", today)).toBe(false);
    expect(overlapsPdfYear("2026-11-01", "2026-11-05", today)).toBe(false);
  });

  it("строка-пометка без дат остаётся всегда", () => {
    expect(overlapsPdfYear("", "", today)).toBe(true);
    expect(overlapsPdfYear(null, undefined, today)).toBe(true);
  });
});
