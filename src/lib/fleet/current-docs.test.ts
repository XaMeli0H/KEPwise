import { describe, expect, it } from "vitest";
import { currentVehicleDocs } from "./current-docs";

describe("currentVehicleDocs — действует последний срок типа", () => {
  it("продлённый HU: старая строка вытеснена новой, у другой машины — своя", () => {
    const docs = [
      { id: "old", vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2026-09-30" },
      { id: "new", vehicle_id: "v1", doc_type: "tuv_hu", expires_on: "2028-09-30" },
      { id: "v2", vehicle_id: "v2", doc_type: "tuv_hu", expires_on: "2026-09-30" },
    ];
    expect(currentVehicleDocs(docs).map((d) => d.id)).toEqual(["new", "v2"]);
  });

  it("`other` — каждая бумага сама по себе; строка без срока не вытесняет и не попадает", () => {
    const docs = [
      { id: "o1", vehicle_id: "v1", doc_type: "other", expires_on: "2026-01-01" },
      { id: "o2", vehicle_id: "v1", doc_type: "other", expires_on: "2029-01-01" },
      { id: "reg", vehicle_id: "v1", doc_type: "registration", expires_on: "2026-10-01" },
      { id: "regNull", vehicle_id: "v1", doc_type: "registration", expires_on: null },
    ];
    expect(currentVehicleDocs(docs).map((d) => d.id)).toEqual(["o1", "o2", "reg"]);
  });

  it("без vehicle_id (документы одной машины) — по типу", () => {
    const docs = [
      { doc_type: "insurance", expires_on: "2027-01-01" },
      { doc_type: "insurance", expires_on: "2025-01-01" },
    ];
    expect(currentVehicleDocs(docs)).toEqual([{ doc_type: "insurance", expires_on: "2027-01-01" }]);
  });
});
