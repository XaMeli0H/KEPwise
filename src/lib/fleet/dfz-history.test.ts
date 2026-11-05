import { describe, expect, it } from "vitest";
import { dfzHistoryEvents } from "./dfz-history";
import type { VehicleDfzEvent } from "@/types/database";

const base = {
  organization_id: "o", vehicle_id: "v", employee_id: null, link_sent: false, relief_until: null,
  handover_id: null, parent_event_id: null, note: "", source: "human", recorded_by: null,
  created_at: "2026-11-01T00:00:00Z", voided_at: null, voided_by: null,
} as const;
const ev = (o: Partial<VehicleDfzEvent>): VehicleDfzEvent => ({ ...base, id: "x", kind: "qr_issued", occurred_on: "2026-11-01", ...o }) as VehicleDfzEvent;

describe("dfzHistoryEvents", () => {
  const rows = [
    ev({ id: "1", kind: "qr_issued", occurred_on: "2026-11-01" }),
    ev({ id: "2", kind: "copy_issued", occurred_on: "2026-11-03", employee_id: "e1" }),
    ev({ id: "3", kind: "copy_revoked", occurred_on: "2026-11-04", employee_id: "e1", voided_at: "2026-11-04T10:00:00Z" }),
  ];
  const out = dfzHistoryEvents(rows, new Map([["e1", "Anna Beispiel"]]), "de", "Europe/Berlin");

  it("one event per journal row, dates preserved in order", () => {
    expect(out.map((e) => e.date)).toEqual(["2026-11-01", "2026-11-03", "2026-11-04"]);
    expect(out[0].sort < out[1].sort).toBe(true);
  });
  it("copy titles contain the employee name; icons by kind", () => {
    expect(out[1].title).toBe("Kopie ausgegeben an Anna Beispiel");
    expect(out[1].icon).toBe("user");
    expect(out[0].icon).toBe("file");
  });
  it("voided rows are marked", () => {
    expect(out[2].detail).toContain("Storniert");
    expect(out[1].detail).not.toContain("Storniert");
  });
  it("invalidated is danger", () => {
    expect(dfzHistoryEvents([ev({ kind: "invalidated" })], new Map(), "de", "Europe/Berlin")[0].tone).toBe("danger");
    expect(dfzHistoryEvents([ev({ kind: "holder_phone_changed" })], new Map(), "de", "Europe/Berlin")[0].tone).toBe("danger");
  });
});
