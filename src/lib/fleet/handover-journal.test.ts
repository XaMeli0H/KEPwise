import { describe, expect, it } from "vitest";
import {
  collectVehicleHandoverEvents,
  handoverReasonBadge,
  summarizeVehicleHandovers,
  vehicleHandoverExportHref,
  type JournalHandoverRow,
} from "./handover-journal";

const row = (p: Partial<JournalHandoverRow> & { id: string }): JournalHandoverRow => ({
  vehicle_id: "v1",
  from_employee_id: null,
  to_employee_id: null,
  odometer_km: 1000,
  reason: "reassignment",
  reason_note: null,
  note: null,
  submitted_at: "2026-11-02T08:00:00Z",
  created_at: "2026-11-02T07:00:00Z",
  created_by: "u1",
  ...p,
});
const day = (iso: string) => iso.slice(0, 10);

describe("collectVehicleHandoverEvents", () => {
  it("сторона по to_employee_id: есть — выдача ему, нет — возврат от сдавшего", () => {
    const ev = collectVehicleHandoverEvents(
      [row({ id: "a", to_employee_id: "e2", from_employee_id: "e1" }), row({ id: "b", from_employee_id: "e1" })],
      day,
    );
    expect(ev.map((e) => [e.kind, e.employeeId])).toEqual([
      ["issued", "e2"],
      ["returned", "e1"],
    ]);
  });

  it("порядок — по дню, внутри дня по моменту подписания; день считает переданная функция", () => {
    const ev = collectVehicleHandoverEvents(
      [
        row({ id: "late", submitted_at: "2026-11-03T10:00:00Z" }),
        row({ id: "second", submitted_at: "2026-11-02T09:00:00Z" }),
        row({ id: "first", submitted_at: "2026-11-02T08:00:00Z" }),
        // Черновик без submitted_at — момент по created_at (в журнал такие не попадают, но порядок не ломают).
        row({ id: "draft", submitted_at: null, created_at: "2026-11-01T05:00:00Z" }),
      ],
      day,
    );
    expect(ev.map((e) => e.id)).toEqual(["draft", "first", "second", "late"]);
  });
});

describe("summarizeVehicleHandovers", () => {
  it("считает выдачи, возвраты, разные машины и разных водителей", () => {
    const ev = collectVehicleHandoverEvents(
      [
        row({ id: "a", to_employee_id: "e1", vehicle_id: "v1" }),
        row({ id: "b", from_employee_id: "e1", vehicle_id: "v1" }),
        row({ id: "c", to_employee_id: "e1", vehicle_id: "v2" }),
        row({ id: "d", to_employee_id: "e2", vehicle_id: "v2" }),
      ],
      day,
    );
    expect(summarizeVehicleHandovers(ev)).toEqual({ issued: 3, returned: 1, vehicles: 2, drivers: 2 });
  });
});

describe("handoverReasonBadge", () => {
  const t = (k: string) => `[${k}]`;
  it("обычную перестановку не помечает, остальные причины — подписью словаря", () => {
    expect(handoverReasonBadge({ reason: "reassignment", reasonNote: "" }, t)).toBeUndefined();
    expect(handoverReasonBadge({ reason: "breakdown", reasonNote: "" }, t)).toBe("[replaceReasonBreakdown]");
    expect(handoverReasonBadge({ reason: "archive_replacement", reasonNote: "" }, t)).toBe("[replaceReasonArchive]");
  });
  it("«Другое» — своим текстом, а без текста — подписью «Другое»", () => {
    expect(handoverReasonBadge({ reason: "other", reasonNote: " сгорело сцепление " }, t)).toBe("сгорело сцепление");
    expect(handoverReasonBadge({ reason: "other", reasonNote: "" }, t)).toBe("[replaceReasonOther]");
  });
});

describe("vehicleHandoverExportHref", () => {
  it("период уходит явно и читается тем же разбором, что на экране", async () => {
    const { parseHandoverPeriod } = await import("@/lib/cards/handover-period");
    const href = vehicleHandoverExportHref({ from: "2026-10-01", to: "2026-10-31" }, "pdf", "ru");
    const url = new URL(href, "http://x");
    expect(url.pathname).toBe("/api/fleet/handovers/export");
    expect(url.searchParams.get("format")).toBe("pdf");
    expect(url.searchParams.get("locale")).toBe("ru");
    const q = url.searchParams;
    expect(parseHandoverPeriod({ p: q.get("p"), from: q.get("from"), to: q.get("to") }, "2026-11-12")).toEqual({
      preset: "custom",
      from: "2026-10-01",
      to: "2026-10-31",
    });
  });
});
