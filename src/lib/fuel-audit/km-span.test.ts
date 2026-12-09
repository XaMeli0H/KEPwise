import { describe, expect, it } from "vitest";
import { kmSpanView } from "./km-span";

const fmt = { num: (v: number) => String(v), date: (iso: string) => iso, label: (k: string) => k };

const base = {
  rule: "K",
  period_from: "2026-11-01",
  period_to: "2026-11-30",
  details: {
    fromDay: "2026-10-28", toDay: "2026-12-01", fromKm: 100000, toKm: 104000,
    fromSource: "handover", toSource: "handover", workdays: 25, days: 23, expectedKm: 3000, km: 4000, drivers: 2,
    gapDays: "2026-11-10,2026-11-11",
  },
};

describe("kmSpanView", () => {
  it("строит полоску от раннего показания до позднего и метит месяц, отрезок и дни без плана", () => {
    const v = kmSpanView(base, fmt)!;
    expect(v.strip[0].day).toBe("2026-10-28");
    expect(v.strip.at(-1)!.day).toBe("2026-12-01");
    expect(v.strip).toHaveLength(35);
    expect(v.strip.filter((d) => d.inMonth)).toHaveLength(30);
    expect(v.strip.every((d) => d.inSpan)).toBe(true);
    expect(v.strip.filter((d) => d.gap).map((d) => d.day)).toEqual(["2026-11-10", "2026-11-11"]);
  });

  it("три шага по порядку, строка дней без плана — только когда они есть", () => {
    expect(kmSpanView(base, fmt)!.lines.map((l) => l.key)).toEqual([
      "auditKmLineReadings", "auditKmLinePlan", "auditKmLineGaps", "auditKmLineFact",
    ]);
    expect(kmSpanView(base, fmt)!.lines[0].values.span).toBe("35");
    const noGaps = { ...base, details: { ...base.details, gapDays: "" } };
    expect(kmSpanView(noGaps, fmt)!.lines.map((l) => l.key)).toEqual(["auditKmLineReadings", "auditKmLinePlan", "auditKmLineFact"]);
  });

  it("дни ремонта — своя строка диапазонами (выходные не рвут ремонт) и своя метка в полоске (№641)", () => {
    // 29.10 чт, 30.10 пт, 02.11 пн, 03.11 вт — один ремонт; 10.11 — отдельный день.
    const v = kmSpanView({ ...base, details: { ...base.details, gapDays: "", repairDays: "2026-10-29,2026-10-30,2026-11-02,2026-11-03,2026-11-10" } }, fmt)!;
    expect(v.lines.map((l) => l.key)).toEqual(["auditKmLineReadings", "auditKmLinePlan", "auditKmLineRepair", "auditKmLineFact"]);
    expect(v.lines[2].values.list).toBe("2026-10-29–2026-11-03, 2026-11-10");
    expect(v.strip.filter((d) => d.repair).map((d) => d.day)).toEqual(["2026-10-29", "2026-10-30", "2026-11-02", "2026-11-03", "2026-11-10"]);
    expect(v.strip.some((d) => d.gap)).toBe(false);
  });

  it("отрезок внутри месяца: дни месяца вне показаний не в отрезке", () => {
    const v = kmSpanView({ ...base, details: { ...base.details, fromDay: "2026-11-05", toDay: "2026-11-20" } }, fmt)!;
    expect(v.strip).toHaveLength(30);
    expect(v.strip.filter((d) => d.inSpan)).toHaveLength(16);
  });

  it("прежняя находка без источников и чужое правило — без вида по шагам", () => {
    expect(kmSpanView({ ...base, details: { ...base.details, fromSource: "" } }, fmt)).toBeNull();
    expect(kmSpanView({ ...base, rule: "A9" }, fmt)).toBeNull();
  });
});
