import { describe, expect, it } from "vitest";
import { dossierFileName } from "./file-name";

describe("dossierFileName", () => {
  it("номер машины и дата, без пробелов и спецсимволов", () => {
    expect(dossierFileName({ subject: "Mercedes-Benz Sprinter · B-KEP 1016 · № 16" }, "pdf", "2026-09-15")).toBe("Fahrzeugakte_B-KEP-1016_2026-09-15.pdf");
  });
  it("Excel — .xlsx", () => {
    expect(dossierFileName({ subject: "B-KEP 1016" }, "xlsx", "2026-09-15").endsWith(".xlsx")).toBe(true);
  });
  it("без номера — запасное слово, а не пустое место", () => {
    expect(dossierFileName({ subject: "Ford Transit" }, "pdf", "2026-09-15")).toBe("Fahrzeugakte_vehicle_2026-09-15.pdf");
  });
  it("кавычки и слэши в номере не попадают в имя", () => {
    expect(dossierFileName({ subject: 'B/"K" 12' }, "pdf", "2026-09-15")).toBe("Fahrzeugakte_B-K-12_2026-09-15.pdf");
  });
});
