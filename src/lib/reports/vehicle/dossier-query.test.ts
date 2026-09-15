import { describe, expect, it } from "vitest";
import { canDownload, defaultSections, dossierQuery, PERIOD_ISSUE_KEY, periodIssue } from "./dossier-query";
import { messages } from "@/lib/i18n/messages";
import { parseDossierParams, VEHICLE_SECTIONS } from "./params";

const VEH = "5b0c1f7e-2a4d-4c8e-9f10-1234567890ab";
const base = {
  vehicleId: VEH, periodMode: "all" as const, from: "", to: "", locale: "ru" as const,
  format: "pdf" as const, attachments: "sketches" as const, names: false, sections: ["timeline", "damage"] as const,
};

describe("адрес выгрузки из формы", () => {
  it("читается маршрутом ровно так, как выбрано", () => {
    const p = parseDossierParams(new URLSearchParams(dossierQuery({ ...base, sections: [...base.sections] }, VEHICLE_SECTIONS)), "de");
    expect(p).toEqual({
      vehicleId: VEH, period: { from: null, to: null }, locale: "ru", format: "pdf",
      attachments: "sketches", showNames: false, sections: ["timeline", "damage"],
    });
  });

  it("период «с… по…» уходит датами, «вся история» — без дат", () => {
    const range = new URLSearchParams(dossierQuery({ ...base, sections: [], periodMode: "range", from: "2026-01-01", to: "2026-03-31" }, VEHICLE_SECTIONS));
    expect(range.get("from")).toBe("2026-01-01");
    expect(range.get("to")).toBe("2026-03-31");
    const all = new URLSearchParams(dossierQuery({ ...base, sections: [], from: "2026-01-01", to: "2026-03-31" }, VEHICLE_SECTIONS));
    expect(all.has("from")).toBe(false);
    expect(all.has("to")).toBe(false);
  });

  it("имена — names=1, Excel — вложения none", () => {
    const q = new URLSearchParams(dossierQuery({ ...base, sections: [], names: true, format: "xlsx", attachments: "all" }, VEHICLE_SECTIONS));
    expect(q.get("names")).toBe("1");
    expect(q.get("format")).toBe("xlsx");
    expect(q.get("attachments")).toBe("none");
  });

  it("порядок разделов — порядок документа, а не порядок кликов", () => {
    const q = new URLSearchParams(dossierQuery({ ...base, sections: ["statuses", "timeline", "fuel"] }, VEHICLE_SECTIONS));
    expect(q.get("sections")).toBe("timeline,fuel,statuses");
  });

  it("по умолчанию отмечено всё, кроме внутренних разделов", () => {
    expect(defaultSections(VEHICLE_SECTIONS)).toEqual(VEHICLE_SECTIONS.filter((s) => !s.internal).map((s) => s.id));
    expect(defaultSections(VEHICLE_SECTIONS)).not.toContain("repairs");
    expect(defaultSections(VEHICLE_SECTIONS)).not.toContain("fuel");
  });
});

describe("период «с… по…» и кнопка", () => {
  const TODAY = "2026-09-15";
  it("вся история — без замечаний, даты не важны", () => {
    expect(periodIssue("all", "", "", TODAY)).toBeNull();
    expect(periodIssue("all", "2026-09-01", "2026-01-01", TODAY)).toBeNull();
  });
  it("обе даты пусты — missing, кнопка выключена даже с машиной", () => {
    expect(periodIssue("range", "", "", TODAY)).toBe("missing");
    expect(canDownload("veh", "missing")).toBe(false);
  });
  it("одна граница — можно", () => {
    expect(periodIssue("range", "2026-03-01", "", TODAY)).toBeNull();
    expect(periodIssue("range", "", "2026-06-30", TODAY)).toBeNull();
    expect(canDownload("veh", null)).toBe(true);
  });
  it("«с» позже «по» — conflict", () => {
    expect(periodIssue("range", "2026-07-01", "2026-06-30", TODAY)).toBe("conflict");
  });
  it("«по» позже сегодня — future, как конфликт; сегодня — можно", () => {
    expect(periodIssue("range", "2026-03-01", "2026-09-16", TODAY)).toBe("future");
    expect(periodIssue("range", "", "2026-09-16", TODAY)).toBe("future");
    expect(periodIssue("range", "2026-03-01", TODAY, TODAY)).toBeNull();
    expect(canDownload("veh", "future")).toBe(false);
  });
  it("«с» позже сегодня без «по» — future (не conflict и не пропуск)", () => {
    expect(periodIssue("range", "2026-09-16", "", TODAY)).toBe("future");
    expect(periodIssue("range", TODAY, "", TODAY)).toBeNull();
  });
  it("без машины кнопка выключена", () => {
    expect(canDownload(null, null)).toBe(false);
  });
  it("ключи замечаний есть в словаре", () => {
    for (const key of Object.values(PERIOD_ISSUE_KEY)) expect(messages.de, key).toHaveProperty(key);
  });
});
