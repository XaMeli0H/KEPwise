import { describe, expect, it } from "vitest";
import { fuelExportHref, fuelExportScreenHref, fuelReportHasNamesToggle, parseFuelReport, FUEL_REPORTS } from "./export-params";
import { resolvePeriod } from "./period";

const period = resolvePeriod("invoice_1_15", "2026-09-04");

describe("выбор отчёта", () => {
  it("мусор из адреса — «Заправки», а не пустой экран", () => {
    expect(parseFuelReport("audit")).toBe("audit");
    expect(parseFuelReport("groups")).toBe("groups");
    expect(parseFuelReport("cards")).toBe("cards");
    expect(parseFuelReport("../etc")).toBe("transactions");
    expect(parseFuelReport(undefined)).toBe("transactions");
  });

  it("у каждой строки реестра свой маршрут выгрузки", () => {
    expect(FUEL_REPORTS.map((r) => r.path)).toEqual([
      "/api/fuel/transactions/export",
      "/api/fuel/audit/export",
      "/api/fuel/groups/export",
      "/api/fuel/cards/export",
    ]);
  });

  it("строка реестра ведёт на общий экран с выбранным отчётом", () => {
    expect(fuelExportScreenHref("groups")).toBe("/reports/fuel?report=groups");
  });
});

describe("адрес выгрузки", () => {
  it("период, язык документа и формат — в адресе", () => {
    const href = fuelExportHref({ report: "audit", period, locale: "ro", format: "csv", names: false });
    const q = new URLSearchParams(href.split("?")[1]);
    expect(href.startsWith("/api/fuel/audit/export?")).toBe(true);
    expect(q.get("preset")).toBe("invoice_1_15");
    expect(q.get("anchor")).toBe("2026-09-01");
    expect(q.get("locale")).toBe("ro");
    expect(q.get("format")).toBe("csv");
  });

  it("галочки имён нет — параметра нет; есть — names=1", () => {
    expect(fuelExportHref({ report: "transactions", period, locale: "de", format: "xlsx", names: false })).not.toContain("names");
    expect(fuelExportHref({ report: "transactions", period, locale: "de", format: "xlsx", names: true })).toContain("names=1");
  });

  it("у передач карт галочки имён нет: имена в протоколе всегда, и names=1 в адрес не попадает", () => {
    expect(fuelReportHasNamesToggle("cards")).toBe(false);
    expect(fuelReportHasNamesToggle("transactions")).toBe(true);
    const href = fuelExportHref({ report: "cards", period, locale: "de", format: "pdf", names: true });
    expect(href.startsWith("/api/fuel/cards/export?")).toBe(true);
    expect(href).not.toContain("names");
  });

  it("свой отрезок несёт обе даты: без них маршрут взял бы один день якоря", () => {
    const custom = resolvePeriod("custom", "2026-08-01", { from: "2026-08-01", to: "2026-08-31" });
    const q = new URLSearchParams(
      fuelExportHref({ report: "groups", period: custom, locale: "de", format: "xlsx", names: false }).split("?")[1],
    );
    expect([q.get("from"), q.get("to")]).toEqual(["2026-08-01", "2026-08-31"]);
  });
});
