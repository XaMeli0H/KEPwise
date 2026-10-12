// Документы покупки оборудования: папка и свёртка журнала для экрана.
import { describe, expect, it } from "vitest";
import type { WorkshopEquipmentFile } from "@/types/database";
import { equipmentFileFolder, equipmentFileRows } from "./equipment-files";

const row = (over: Partial<WorkshopEquipmentFile>): WorkshopEquipmentFile => ({
  id: "f1", company_id: "c", equipment_id: "e", file_path: "c/workshop/equipment/e/a.pdf", file_name: "Rechnung.pdf",
  recorded_by: "u1", created_at: "2026-10-12T10:00:00Z", ...over,
});
const day = (ts: string) => ts.slice(0, 10);
const author = (id: string) => (id === "u1" ? "Anna" : "Boris");

describe("equipmentFileFolder", () => {
  it("папка на фирме, под предметом, с хвостовым слэшем", () => {
    expect(equipmentFileFolder("c", "e")).toBe("c/workshop/equipment/e/");
  });
});

describe("equipmentFileRows", () => {
  it("пустой журнал — пусто", () => {
    expect(equipmentFileRows([], day, author)).toEqual([]);
  });
  it("два файла — оба в списке, второй не заменяет первый", () => {
    const rows = equipmentFileRows([row({}), row({ id: "f2", file_name: "Garantie.jpg", created_at: "2026-10-13T09:00:00Z" })], day, author);
    expect(rows.map((r) => r.name)).toEqual(["Rechnung.pdf", "Garantie.jpg"]);
    expect(rows[1]).toEqual({ id: "f2", name: "Garantie.jpg", on: "2026-10-13", authorName: "Anna" });
  });
});
