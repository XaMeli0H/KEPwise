import { describe, expect, it } from "vitest";
import { actKmText, actOdometerFixes, correctableActs, type ActOdometerRow } from "./act-odometer";

const row = (p: Partial<ActOdometerRow>): ActOdometerRow => ({
  handover_id: "h1",
  source: "handover",
  odometer: 1_111_395,
  voided_at: null,
  voided_by: null,
  void_reason: "",
  ...p,
});

describe("actOdometerFixes — исправленный пробег акта", () => {
  it("аннулированная точка акта + живая ручная с тем же актом = исправление", () => {
    const fixes = actOdometerFixes([
      row({ voided_at: "2026-10-05T10:00:00Z", voided_by: "u1", void_reason: "лишняя единица" }),
      row({ source: "manual", odometer: 111_395 }),
    ]);
    expect(fixes.get("h1")).toEqual({
      correctKm: 111_395,
      reason: "лишняя единица",
      at: "2026-10-05T10:00:00Z",
      byUserId: "u1",
    });
  });

  it("живая точка акта — исправления нет, даже если рядом есть ручная", () => {
    const fixes = actOdometerFixes([row({}), row({ source: "manual", odometer: 111_395 })]);
    expect(fixes.has("h1")).toBe(false);
  });

  it("аннулирована без верного числа (правка до 221) — исправление без числа", () => {
    const fixes = actOdometerFixes([row({ voided_at: "2026-10-05T10:00:00Z", void_reason: "опечатка" })]);
    expect(fixes.get("h1")?.correctKm).toBeNull();
    expect(fixes.get("h1")?.reason).toBe("опечатка");
  });

  it("аннулированная ручная не считается верным числом; точки без акта игнорируются", () => {
    const fixes = actOdometerFixes([
      row({ voided_at: "2026-10-05T10:00:00Z" }),
      row({ source: "manual", odometer: 5, voided_at: "2026-10-05T11:00:00Z" }),
      row({ handover_id: null, source: "manual", odometer: 7 }),
    ]);
    expect(fixes.get("h1")?.correctKm).toBeNull();
    expect(fixes.size).toBe(1);
  });
});

describe("actKmText — пробег акта строкой", () => {
  const fmt = (n: number) => n.toLocaleString("de-DE");
  it("без исправления — число акта", () => {
    expect(actKmText(111_395, null, fmt)).toBe("111.395");
  });
  it("с исправлением — подписанное → верное", () => {
    expect(actKmText(1_111_395, { correctKm: 111_395 }, fmt)).toBe("1.111.395 → 111.395");
  });
  it("аннулировано без верного числа — число акта, пометку ставит вызывающий", () => {
    expect(actKmText(1_111_395, { correctKm: null }, fmt)).toBe("1.111.395");
  });
});

describe("correctableActs — у каких актов есть кнопка «Исправить пробег»", () => {
  it("только у актов с живой точкой акта в журнале", () => {
    const set = correctableActs([
      row({ handover_id: "live" }),
      row({ handover_id: "fixed", voided_at: "2026-10-05T10:00:00Z" }),
      row({ handover_id: "manual-only", source: "manual" }),
    ]);
    expect([...set]).toEqual(["live"]);
  });
});
