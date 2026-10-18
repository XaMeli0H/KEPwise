import { describe, it, expect } from "vitest";
import { driverShareHeaders, driverShareRows, warenschadenExportHeaders, warenschadenExportRow } from "./export-rows";
import { monthSummary } from "./stats";
import type { WarenschadenListItem } from "./query";

const lost = {
  id: "c1",
  parcel_number: "481529158714",
  client_claim_no: "WS-1",
  received_on: "2026-10-05",
  status: "lost",
  kind: "damaged",
  amount_eur: 100,
  company_eur: 50,
  driver_eur: 50,
  fault_level: "medium",
  client_tour_no: "6402",
  driver_id: "d1",
  driverName: "Ion Popescu",
  search_due_at: "2026-10-08T21:59:59Z",
  closed_at: "2026-10-12T22:30:00Z",
  no_prior_complaint: true,
  complaintRef: { id: "k1", client_task_no: "TSK 1" },
} as unknown as WarenschadenListItem;

const expected = {
  ...lost,
  id: "c2",
  status: "expected",
  received_on: null,
  kind: null,
  amount_eur: null,
  company_eur: null,
  driver_eur: null,
  fault_level: null,
  search_due_at: null,
  closed_at: null,
  no_prior_complaint: false,
  complaintRef: null,
} as unknown as WarenschadenListItem;

describe("warenschadenExportRow", () => {
  it("headers: ru contains Schaden-Nr., one cell per header", () => {
    const h = warenschadenExportHeaders("ru");
    expect(h).toContain("Schaden-Nr.");
    expect(warenschadenExportRow(lost, "ru", "Europe/Berlin")).toHaveLength(h.length);
  });

  it("lost: company, driver, fault and amounts", () => {
    const h = warenschadenExportHeaders("de");
    const row = warenschadenExportRow(lost, "de", "Europe/Berlin");
    expect(row[h.indexOf("Schaden-Nr.")]).toBe("WS-1");
    expect(row).toContain(100);
    expect(row.filter((c) => c === 50)).toHaveLength(2);
    expect(row).toContain("Ion Popescu");
    expect(row).toContain("mittel");
    expect(row).toContain("TSK 1");
  });

  it("expected: no amount, no shares", () => {
    const row = warenschadenExportRow(expected, "de", "Europe/Berlin");
    expect(row.some((c) => typeof c === "number")).toBe(false);
    expect(row).toContain("");
  });
});

describe("driverShareRows", () => {
  it("one row per driver with amounts and fault split; shares only from lost", () => {
    const s = monthSummary([lost, expected], "2026-10");
    const names = new Map([["d1", "Ion Popescu"]]);
    const rows = driverShareRows(s, names, "de");
    expect(rows).toHaveLength(1);
    expect(rows[0]).toHaveLength(driverShareHeaders("de").length);
    expect(rows[0][0]).toBe("Ion Popescu");
    expect(rows[0]).toContain(50);
  });

  it("driver without a name is labelled, not leaked as an id", () => {
    const s = monthSummary([{ ...lost, driver_id: null } as unknown as WarenschadenListItem], "2026-10");
    const rows = driverShareRows(s, new Map(), "de");
    expect(rows[0][0]).toBe("Kein Fahrer");
  });
});
