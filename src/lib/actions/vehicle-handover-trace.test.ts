// След источника пробега в акте передачи (спек 2026-10-17): пишется после проведённого акта.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown };
const calls: Call[] = [];
/** Статус, который оставил триггер после UPDATE vehicles. */
let statusAfterUpdate = "active";
let handoverSeq = 0;
let failSubmit = false;

function fakeDb() {
  return {
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
    from(table: string) {
      const call: Call = { table, op: "select" };
      let single = false;
      let busyLookup = false;
      let eqId: unknown;
      let eqAssigned: unknown;
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "is", "in", "order", "limit", "range"]) {
        b[m] = (...a: unknown[]) => {
          if (m === "eq" && a[0] === "assigned_employee_id") { busyLookup = true; eqAssigned = a[1]; }
          if (m === "eq" && a[0] === "id") eqId = a[1];
          return b;
        };
      }
      b.insert = (payload: unknown) => { call.op = "insert"; call.payload = payload; return b; };
      b.update = (payload: unknown) => { call.op = "update"; call.payload = payload; return b; };
      b.delete = () => { call.op = "delete"; return b; };
      b.single = () => { single = true; return b; };
      b.maybeSingle = () => { single = true; return b; };
      b.then = (resolve: (r: { data: unknown; error: null }) => unknown) => {
        calls.push(call);
        let data: unknown;
        if (call.op === "select") {
          if (table === "vehicles" && eqId === "vNew") {
            data = { id: "vNew", fleet_number: "9", plate_number: "KW 9", assigned_employee_id: "d1", is_archived: false };
          } else if (table === "vehicles" && eqAssigned === "e1") {
            data = { id: "vOld", fleet_number: "5", plate_number: "KW 5" };
          } else if (table === "vehicles") {
            data = busyLookup ? null : { id: "v1", fleet_number: "7", plate_number: "KW 1", assigned_employee_id: "e1", is_archived: false };
          } else if (table === "employees") data = { id: "e1", full_name: "Ion" };
          else data = single ? null : [];
        } else if (call.op === "update" && table === "vehicles") {
          data = [{ id: "v1", status: statusAfterUpdate }];
        } else if (call.op === "update" && table === "vehicle_handovers" && (call.payload as { status?: string }).status === "submitted") {
          data = failSubmit ? [] : [{ id: "h1" }];
        } else if (call.op === "insert" && table === "vehicle_handovers") {
          const id = `h${++handoverSeq}`;
          data = single ? { id } : [{ id }];
        } else {
          data = single ? { id: "h1" } : [{ id: "h1" }];
        }
        return resolve({ data, error: null });
      };
      return b;
    },
    // С 265 назначение по акту — rpc vehicle_assign_by_handover: статус после
    // триггера ремонта она возвращает в ответе.
    rpc: async (name: string) => {
      calls.push({ table: `rpc:${name}`, op: "rpc" });
      return name === "vehicle_assign_by_handover"
        ? { data: { status: statusAfterUpdate, previous: "e1" }, error: null }
        : { data: null, error: null };
    },
  };
}

vi.mock("@/lib/fleet/odometer-trace-server", () => ({ writeOdometerTrace: vi.fn(async () => null) }));
vi.mock("@/lib/telematics/odometer-prefill-server", () => ({ loadOdometerPrefills: async () => ({}) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/fleet/assignment-server", () => ({ followVehicleAssignment: vi.fn(async () => true) }));
vi.mock("@/lib/fuel-audit/recompute-server", () => ({ recomputeQuietly: async () => {} }));
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  recomputeFindingsQuietly: async () => {},
  halvesForDates: () => [],
  currentAndPreviousHalves: () => [],
}));
vi.mock("@/lib/fleet/damage-view", () => ({
  getOpenVehicleDamageMarks: async () => [],
  getOpenVehicleDamageMarksForReport: async () => [],
}));
vi.mock("@/lib/report/photo-data-urls", () => ({ photoDataUrls: async () => [] }));
vi.mock("@/lib/report/handover-report-html", () => ({ buildReplacementReportFile: () => ({ html: "<html></html>" }) }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru", full_name: "Admin" },
    organization: { id: "org-1", name: "Org", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
  }),
  canEditModule: () => true,
  editRefusalCode: (_s: unknown, c = "forbidden") => c,
}));

const { handOverVehicle, replaceDriverVehicle } = await import("./vehicle-handover-actions");
const { writeOdometerTrace } = await import("@/lib/fleet/odometer-trace-server");

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const base = {
  mode: "return" as const,
  employeeId: "e1",
  vehicleId: "v1",
  reason: "breakdown" as const,
  driverSignature: { name: "Ion", dataUrl: PNG },
  companySignature: { name: "Boss", dataUrl: PNG },
};

beforeEach(() => {
  calls.length = 0;
  statusAfterUpdate = "at_base";
  handoverSeq = 0;
  failSubmit = false;
  vi.mocked(writeOdometerTrace).mockClear();
});

describe("handOverVehicle и след источника пробега", () => {
  it("после проведённого акта пишет след handover с id акта, пробегом, токеном и флагом", async () => {
    const res = await handOverVehicle({
      ...base,
      leg: { odometerKm: 152310, note: null, photos: [], newMarks: [], trackerToken: "tok", trackerFilled: true },
    });
    expect(res.success).toBe(true);
    expect(writeOdometerTrace).toHaveBeenCalledTimes(1);
    expect(writeOdometerTrace).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: "org-1",
        vehicleId: "v1",
        process: "handover",
        recordId: "h1",
        odometer: 152310,
        token: "tok",
        filled: true,
        recordedBy: "u1",
      }),
    );
  });

  it("токен чужой машины тоже передаётся: manual решает writeOdometerTrace", async () => {
    await handOverVehicle({
      ...base,
      leg: { odometerKm: 1000, note: null, photos: [], newMarks: [], trackerToken: "other-vehicle-token", trackerFilled: true },
    });
    expect(writeOdometerTrace).toHaveBeenCalledWith(
      expect.objectContaining({ token: "other-vehicle-token", odometer: 1000 }),
    );
  });

  it("без токена след всё равно пишется (manual без снимка)", async () => {
    await handOverVehicle({ ...base, leg: { odometerKm: 1000, note: null, photos: [], newMarks: [] } });
    expect(writeOdometerTrace).toHaveBeenCalledWith(expect.objectContaining({ token: undefined, filled: undefined }));
  });
});

describe("replaceDriverVehicle и след по ногам", () => {
  const leg = (km: number, trackerToken: string) => ({ odometerKm: km, note: null, photos: [], newMarks: [], trackerToken, trackerFilled: true });
  const replace = {
    reason: "breakdown" as const,
    reasonNote: null,
    newVehicleId: "vNew",
    oldVehicle: leg(100, "old-token"),
    newVehicle: leg(200, "new-token"),
    signature: { name: "Ion", dataUrl: PNG },
    companySignature: { name: "Boss", dataUrl: PNG },
    donorConfirmed: true,
  };

  it("три ноги пишут три следа с разными recordId; донор несёт токен новой машины", async () => {
    const res = await replaceDriverVehicle("e1", replace);
    expect(res.success).toBe(true);
    const args = vi.mocked(writeOdometerTrace).mock.calls.map((c) => c[0]);
    expect(args).toHaveLength(3);
    expect(new Set(args.map((a) => a.recordId)).size).toBe(3);
    const byVehicle = (v: string) => args.filter((a) => a.vehicleId === v);
    expect(byVehicle("vOld")).toHaveLength(1);
    expect(byVehicle("vOld")[0]).toMatchObject({ token: "old-token", odometer: 100, process: "handover" });
    const onNew = byVehicle("vNew");
    expect(onNew).toHaveLength(2); // донор сдаёт и новый водитель принимает ту же машину
    expect(onNew.every((a) => a.token === "new-token" && a.odometer === 200)).toBe(true);
  });

  it("акт не проведён (submit пуст) — след не пишется", async () => {
    failSubmit = true;
    const res = await handOverVehicle({ ...base, leg: leg(1000, "tok") });
    expect(res.success).toBe(false);
    expect(writeOdometerTrace).not.toHaveBeenCalled();
  });
});
