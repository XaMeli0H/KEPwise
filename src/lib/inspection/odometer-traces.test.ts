import { beforeEach, describe, expect, it, vi } from "vitest";

// odometer.ts тянет серверный клиент Supabase (next/headers); для подписи следов он не нужен.
vi.mock("@/lib/supabase/server", () => ({ createClient: vi.fn() }));
vi.mock("@/lib/auth/authors", () => ({ authorNames: vi.fn() }));
const loadVehicleOdometerTraces = vi.fn();
vi.mock("@/lib/fleet/odometer-trace-server", () => ({
  loadVehicleOdometerTraces: (...a: unknown[]) => loadVehicleOdometerTraces(...a),
}));

import { withOdometerTraces, type OdometerJournalEntry } from "./odometer";
import type { VehicleOdometerTrace } from "@/lib/fleet/odometer-trace-match";

const org = { id: "org-1", parent_id: null };

const entry = (p: Partial<OdometerJournalEntry>): OdometerJournalEntry => ({
  id: "pt-1",
  odometer: 83_850,
  recordedAt: "2026-10-17T23:04:49.349Z",
  source: "manual",
  voidedAt: null,
  voidReason: "",
  authorName: "Eval Bot",
  recordedBy: "u1",
  canVoid: true,
  handoverId: null,
  ...p,
});

const trace = (p: Partial<VehicleOdometerTrace>): VehicleOdometerTrace => ({
  process: "inspection",
  recordId: "ins-1",
  odometer: 83_850,
  recordedBy: "u1",
  createdAt: "2026-10-17T23:04:49.375Z",
  source: "telematics",
  telematicsKm: 83_850,
  telematicsAt: "2026-10-17T23:00:00Z",
  ...p,
});

describe("withOdometerTraces — блок «Одометр» подписывает точки той же логикой, что история машины (18.10)", () => {
  beforeEach(() => loadVehicleOdometerTraces.mockReset());

  it("точка Check-up получает след осмотра, записанный той же сессией", async () => {
    loadVehicleOdometerTraces.mockResolvedValue([trace({})]);
    const [e] = await withOdometerTraces(org, "v1", [entry({})]);
    expect(loadVehicleOdometerTraces).toHaveBeenCalledWith(org, "v1");
    expect(e.trace).toEqual({ source: "telematics", telematicsKm: 83_850, telematicsAt: "2026-10-17T23:00:00Z" });
  });

  it("точка ремонта — след repair_finish; «Внести пробег» — свой след по id; акт — по handover_id", async () => {
    loadVehicleOdometerTraces.mockResolvedValue([
      trace({ process: "repair_finish", recordId: "rep-1", odometer: 99_430 }),
      trace({ process: "manual", recordId: "pt-m", odometer: 82_537, source: "manual", telematicsKm: 82_500 }),
      trace({ process: "handover", recordId: "h-1", odometer: 99_412 }),
    ]);
    const out = await withOdometerTraces(org, "v1", [
      entry({ id: "pt-r", source: "repair", odometer: 99_430, recordedAt: "2026-10-17T23:08:59.054Z" }),
      entry({ id: "pt-m", source: "manual", odometer: 82_537, recordedAt: "2026-01-01T00:00:00Z" }),
      entry({ id: "pt-h", source: "handover", odometer: 99_412, handoverId: "h-1", recordedAt: "2026-01-01T00:00:00Z" }),
    ]);
    expect(out.map((e) => e.trace?.source)).toEqual(["telematics", "manual", "telematics"]);
    expect(out[1].trace?.telematicsKm).toBe(82_500);
  });

  it("пустые состояния: нет записей — следы не читаются; нет следов — записи как были, без поля", async () => {
    expect(await withOdometerTraces(org, "v1", [])).toEqual([]);
    expect(loadVehicleOdometerTraces).not.toHaveBeenCalled();
    loadVehicleOdometerTraces.mockResolvedValue([]);
    const [e] = await withOdometerTraces(org, "v1", [entry({})]);
    expect(e).not.toHaveProperty("trace");
  });

  it("старая точка без следа и точка телематики остаются без пометки, даже когда следы у машины есть", async () => {
    loadVehicleOdometerTraces.mockResolvedValue([trace({})]);
    const out = await withOdometerTraces(org, "v1", [
      entry({ id: "old", odometer: 76_303, recordedAt: "2026-08-31T22:00:00Z", recordedBy: "u9" }),
      entry({ id: "tele", source: "telematics", recordedBy: null }),
    ]);
    expect(out.every((e) => e.trace === undefined)).toBe(true);
  });
});
