import { describe, expect, it } from "vitest";
import { handoverExportHref, handoverPeriodHref, parseHandoverPeriod } from "./handover-period";

const TODAY = "2026-10-05";

describe("parseHandoverPeriod", () => {
  it("без параметров и с мусором — этот месяц целиком", () => {
    expect(parseHandoverPeriod({}, TODAY)).toEqual({ preset: "this", from: "2026-10-01", to: "2026-10-31" });
    expect(parseHandoverPeriod({ p: "../x" }, TODAY).preset).toBe("this");
  });

  it("прошлый месяц — через границу года тоже", () => {
    expect(parseHandoverPeriod({ p: "prev" }, TODAY)).toEqual({ preset: "prev", from: "2026-09-01", to: "2026-09-30" });
    expect(parseHandoverPeriod({ p: "prev" }, "2026-01-15")).toEqual({ preset: "prev", from: "2025-12-01", to: "2025-12-31" });
    expect(parseHandoverPeriod({ p: "prev" }, "2028-03-02").to).toBe("2028-02-29");
  });

  it("свой отрезок — обе даты верные; перевёрнутые меняем местами; неполный — этот месяц", () => {
    expect(parseHandoverPeriod({ p: "custom", from: "2026-08-10", to: "2026-09-20" }, TODAY)).toEqual({
      preset: "custom",
      from: "2026-08-10",
      to: "2026-09-20",
    });
    expect(parseHandoverPeriod({ p: "custom", from: "2026-09-20", to: "2026-08-10" }, TODAY).from).toBe("2026-08-10");
    expect(parseHandoverPeriod({ p: "custom", from: "2026-08-10" }, TODAY).preset).toBe("this");
    expect(parseHandoverPeriod({ p: "custom", from: "2026-02-30", to: "2026-03-01" }, TODAY).preset).toBe("this");
  });
});

describe("адреса", () => {
  it("экран: этот месяц — чистый путь, прошлый — ?p=prev, свой — с датами", () => {
    expect(handoverPeriodHref("/cards/handovers", { preset: "this", from: "2026-10-01", to: "2026-10-31" })).toBe("/cards/handovers");
    expect(handoverPeriodHref("/cards/handovers", { preset: "prev", from: "2026-09-01", to: "2026-09-30" })).toBe("/cards/handovers?p=prev");
    expect(handoverPeriodHref("/cards/handovers", { preset: "custom", from: "2026-08-10", to: "2026-09-20" })).toBe(
      "/cards/handovers?p=custom&from=2026-08-10&to=2026-09-20",
    );
  });

  it("выгрузка — тот же отрезок датами, формат и язык", () => {
    const q = new URLSearchParams(handoverExportHref({ preset: "prev", from: "2026-09-01", to: "2026-09-30" }, "pdf", "ro").split("?")[1]);
    expect([q.get("preset"), q.get("from"), q.get("to"), q.get("format"), q.get("locale")]).toEqual([
      "custom",
      "2026-09-01",
      "2026-09-30",
      "pdf",
      "ro",
    ]);
  });
});
