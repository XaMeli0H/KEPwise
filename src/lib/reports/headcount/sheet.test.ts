import { describe, expect, it } from "vitest";
import { buildHeadcount, type HeadcountEmployee } from "./model";
import { headcountPdfSheet, headcountSheet, monthNames } from "./sheet";

const labels = {
  t: (k: string) => k,
  tf: (k: string, v: Record<string, string | number>) => `${k}:${v.n}`,
  locale: "de",
};
const e: HeadcountEmployee = {
  employment_type: "unknown",
  job_role: "driver",
  employed_since: "2025-03-01",
  employed_until: null,
  archived_on: null,
  internship_started_on: null,
  job_role_since: null,
};

describe("лист Personalbestand", () => {
  const report = buildHeadcount([e], 2024, 2025, "2025-10-03");

  it("шапка: Jahr/Monat, 12 месяцев, среднее", () => {
    const sheet = headcountSheet(report, labels, { depot: false, sheetName: "P" });
    expect(sheet.headers).toEqual(["rptHcYearMonth", ...monthNames("de"), "rptHcAverage"]);
    expect(monthNames("de")[0]).toBe("Jan");
  });

  it("блоки по годам сверху вниз: строка года, десять строк, пустая между блоками", () => {
    const { rows } = headcountSheet(report, labels, { depot: false, sheetName: "P" });
    expect(rows[0][0]).toBe("2024");
    expect(rows[1][0]).toBe("rptHcTotal");
    expect(rows[1].slice(1, 13)).toEqual(Array(12).fill("x"));
    expect(rows[1][13]).toBeNull();
    expect(rows[11].every((c) => c === null)).toBe(true);
    expect(rows[12][0]).toBe("2025");
    // 2025: янв–фев «x», март–октябрь 1, ноябрь–декабрь пусто, среднее 1.
    expect(rows[13].slice(1)).toEqual(["x", "x", 1, 1, 1, 1, 1, 1, 1, 1, null, null, 1]);
  });

  it("примечания — только ненулевые; депо получает свою строку", () => {
    const company = headcountSheet(report, labels, { depot: false, sheetName: "P" }).rows.map((r) => r[0]);
    expect(company).toContain("rptHcNoteKep");
    expect(company).toContain("rptHcNoteUnknownType:1");
    expect(company).not.toContain("rptHcNoteDepot");
    expect(company.some((c) => String(c).startsWith("rptHcNoteNoStart"))).toBe(false);
    const depot = headcountPdfSheet(report, labels, { depot: true, sheetName: "P" });
    expect(depot.note).toContain("rptHcNoteDepot");
  });

  // R3 (/qa 08.10): «Все локации» — это локации человека, а не вся фирма: лист
  // называет, какие локации в нём (в Excel строкой, в PDF — в примечании).
  it("«Все локации» — строка «Локации: …» с включёнными локациями; без списка её нет", () => {
    const tf = (k: string, v: Record<string, string | number>) => `${k}:${v.list ?? v.n}`;
    const opts = { depot: false, sheetName: "P", locations: ["Hauptstandort", "Süd"] };
    const rows = headcountSheet(report, { ...labels, tf }, opts).rows.map((r) => r[0]);
    expect(rows).toContain("allLocSheetLocations:Hauptstandort, Süd");
    expect(headcountPdfSheet(report, { ...labels, tf }, opts).note).toContain("allLocSheetLocations:Hauptstandort, Süd");
    const plain = headcountSheet(report, { ...labels, tf }, { depot: false, sheetName: "P" }).rows.map((r) => r[0]);
    expect(plain.some((c) => String(c).startsWith("allLocSheetLocations"))).toBe(false);
  });
});
