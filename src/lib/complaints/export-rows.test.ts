import { describe, it, expect } from "vitest";
import { complaintExportHeaders, complaintExportRow } from "./export-rows";
import type { ComplaintListItem } from "./query";

const base = {
  client_task_no: "TSK DE2000 0204344",
  parcel_number: "481529158714",
  occurred_on: "2026-10-09",
  delivered_at: "2026-10-08T12:30:00Z",
  client_tour_no: "6402",
  driverName: "Ion Popescu",
  kind: "not_received",
  carrier_category: "Zustellung",
  carrier_reason: "Nicht erhalten",
  value: 12.5,
  description: "a\nb",
  due_at: "2026-10-13T21:59:59Z",
  due_legacy: false,
  status: "resolved",
  resolution: "signature",
  closed_at: "2026-10-12T22:30:00Z",
  deadline: { tone: "none" },
} as unknown as ComplaintListItem;

describe("complaintExportRow", () => {
  it("columns follow the headers and use the new model", () => {
    expect(complaintExportHeaders("de")).toHaveLength(14);
    const row = complaintExportRow(base, ["111", "222"], "de", "Europe/Berlin");
    expect(row).toHaveLength(14);
    expect(row[0]).toBe("TSK DE2000 0204344");
    expect(row[1]).toBe("481529158714, 111, 222");
    expect(row[2]).toBe("2026-10-09");
    expect(row[3]).toBe("2026-10-08");
    expect(row[4]).toBe("6402");
    expect(row[5]).toBe("Ion Popescu");
    expect(row[6]).toBe("Paket nicht erhalten");
    expect(row[7]).toBe("Zustellung / Nicht erhalten");
    expect(row[8]).toBe("2026-10-13"); // 23:59 Berlin, не UTC
    expect(row[9]).toBe("Abgeschlossen: Unterschrift erhalten");
    expect(row[10]).toBe("Unterschrift des Kunden erhalten");
    expect(row[11]).toBe("2026-10-13"); // 00:30 Berlin
    expect(row[12]).toBe(12.5);
    expect(row[13]).toBe("a b");
  });
  it("empty cells for a bare open complaint; legacy has its own note", () => {
    const bare = {
      ...base, client_task_no: null, delivered_at: null, client_tour_no: "", driverName: "", carrier_category: "", carrier_reason: "",
      due_at: null, due_legacy: true, status: "open", resolution: null, closed_at: null,
    } as unknown as ComplaintListItem;
    const row = complaintExportRow(bare, [], "de", "Europe/Berlin");
    expect(row[0]).toBe("");
    expect(row[1]).toBe("481529158714");
    expect(row[3]).toBe("");
    expect(row[7]).toBe("");
    expect(row[8]).toBe("alt, ohne Frist");
    expect(row[10]).toBe("");
    expect(row[11]).toBe("");
  });
});
