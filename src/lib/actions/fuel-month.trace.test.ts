// След источника пробега в месячном обходе (спек 2026-10-17): пишется после точки журнала,
// отказ (odoNotGrowing) следа не оставляет.
import { beforeEach, describe, expect, it, vi } from "vitest";

let lastRow: { odometer: number; recorded_at: string } | null = null;
const writeTrace = vi.fn<(...a: unknown[]) => Promise<null>>(async () => null);
const insertPoint = vi.fn<(...a: unknown[]) => Promise<{ error: string | null; id: string | null }>>(async () => ({ error: null, id: "pt9" }));

function adminDb() {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "in", "is", "order"]) b[m] = () => b;
      const result = () => ({ data: table === "vehicles" ? { id: "v1", organization_id: "org-v", plate_number: "B-1" } : lastRow ? [lastRow] : [], error: null });
      b.limit = () => Promise.resolve(result());
      b.maybeSingle = () => Promise.resolve(result());
      return b;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn(), errorResult: (c: string) => c }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: vi.fn() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => adminDb() }));
vi.mock("@/lib/fuel-audit/fuel-edit-guard", () => ({
  requireFuelEdit: async () => ({ userId: "u1", organization: { id: "org-1", timezone: "Europe/Berlin" }, company: { id: "org-1" } }),
}));
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({ fuelCompanyOrgIds: async () => ["org-1", "org-v"] }));
vi.mock("@/lib/fuel-audit/month-gate-server", () => ({
  loadView: async () => ({ status: "open", input: { vehicles: [{ id: "11111111-1111-4111-8111-111111111111" }], events: [], findings: [] } }),
  passGate: async () => null,
  openStaleClosed: vi.fn(),
}));
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  halvesBetween: () => [],
  recomputeFindings: async () => ({ failed: 0 }),
  recomputeFindingsQuietly: vi.fn(),
}));
vi.mock("@/lib/fleet/odometer-point", () => ({
  MAX_ODOMETER: 2_000_000,
  insertOdometerPointWithId: (...a: unknown[]) => insertPoint(...a),
}));
vi.mock("@/lib/fleet/odometer-trace-server", () => ({ writeOdometerTrace: (...a: unknown[]) => writeTrace(...a) }));

const { addMonthOdometer } = await import("./fuel-month");

beforeEach(() => {
  writeTrace.mockClear();
  insertPoint.mockClear();
  lastRow = null;
});

const VID = "11111111-1111-4111-8111-111111111111";

describe("addMonthOdometer: след пробега", () => {
  it("после точки пишет след monthly_round по id точки", async () => {
    const r = await addMonthOdometer("2026-09", VID, 120_400, { token: "tok", filled: true });
    expect(r).toEqual({ ok: true });
    expect(writeTrace).toHaveBeenCalledTimes(1);
    expect(writeTrace).toHaveBeenCalledWith(
      expect.objectContaining({ process: "monthly_round", recordId: "pt9", vehicleId: VID, odometer: 120_400, token: "tok", filled: true, recordedBy: "u1" }),
    );
  });

  it("без трекера след всё равно пишется (ручной)", async () => {
    await addMonthOdometer("2026-09", VID, 5000);
    expect(writeTrace).toHaveBeenCalledWith(expect.objectContaining({ process: "monthly_round", token: undefined, filled: undefined }));
  });

  it("odoNotGrowing — ни точки, ни следа", async () => {
    lastRow = { odometer: 130_000, recorded_at: "2026-10-01T00:00:00Z" };
    const r = await addMonthOdometer("2026-09", VID, 120_400, { token: "tok", filled: true });
    expect(r).toEqual({ ok: false, error: "odoNotGrowing" });
    expect(insertPoint).not.toHaveBeenCalled();
    expect(writeTrace).not.toHaveBeenCalled();
  });

  it("точка не записалась — следа нет", async () => {
    insertPoint.mockResolvedValueOnce({ error: "boom", id: null });
    const r = await addMonthOdometer("2026-09", VID, 120_400, { token: "tok", filled: true });
    expect(r.ok).toBe(false);
    expect(writeTrace).not.toHaveBeenCalled();
  });
});
