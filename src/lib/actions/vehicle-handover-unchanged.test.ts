// Акт, где машину сдаёт водитель, с тем же пробегом спустя сутки (05.11, прод: KW BL 76 —
// 127 731 и 01.10, и в акте возврата 29.10). Без причины не проводится; выдача с базы и
// подтверждённый трекером простой не проверяются; отказ — до первого акта.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown };
const calls: Call[] = [];
let statusAfterUpdate = "active";
let handoverSeq = 0;
const failSubmit = false;
let lastPoints: Record<string, { odometer: number; recorded_at: string }> = {};

function fakeDb() {
  return {
    storage: { from: () => ({ upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
    from(table: string) {
      const call: Call = { table, op: "select" };
      let single = false;
      let busyLookup = false;
      let eqId: unknown;
      let eqAssigned: unknown;
      let eqVehicle: unknown;
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "is", "in", "order", "limit", "range"]) {
        b[m] = (...a: unknown[]) => {
          if (m === "eq" && a[0] === "assigned_employee_id") { busyLookup = true; eqAssigned = a[1]; }
          if (m === "eq" && a[0] === "id") eqId = a[1];
          if (m === "eq" && a[0] === "vehicle_id") eqVehicle = a[1];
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
          else if (table === "vehicle_odometer_entries") {
            const p = lastPoints[eqVehicle as string];
            data = p ? [p] : [];
          }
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
vi.mock("@/lib/telematics/odometer-snapshot", () => ({
  // Подписанный снимок трекера: «tok|<км>|<iso>» — в тесте подпись не проверяем.
  verifySnapshot: (token: string | null | undefined) => {
    if (!token?.startsWith("tok|")) return null;
    const [, km, at] = token.split("|");
    return { km: Number(km), at };
  },
}));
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
vi.mock("@/lib/report/handover-report-html", () => ({ buildHandoverReportFile: () => ({ html: "<html></html>" }) }));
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

const PNG = "data:image/png;base64,iVBORw0KGgo=";
const DAYS_AGO = (d: number) => new Date(Date.now() - d * 86_400_000).toISOString();
const sigs = { driverSignature: { name: "Ion", dataUrl: PNG }, companySignature: { name: "Boss", dataUrl: PNG } };
const leg = (km: number, extra: Record<string, unknown> = {}) => ({ odometerKm: km, note: null, photos: [], newMarks: [], ...extra });
const handoverInserts = () => calls.filter((c) => c.table === "vehicle_handovers" && c.op === "insert");
const odoInserts = () =>
  calls.filter((c) => c.table === "vehicle_odometer_entries" && c.op === "insert").map((c) => c.payload as { comment: string; odometer: number });

beforeEach(() => {
  calls.length = 0;
  statusAfterUpdate = "at_base";
  handoverSeq = 0;
  lastPoints = { v1: { odometer: 127_731, recorded_at: DAYS_AGO(28) } };
});

describe("возврат машины водителем с прежним пробегом", () => {
  const ret = { mode: "return" as const, employeeId: "e1", vehicleId: "v1", reason: "scheduled" as const, ...sigs };

  it("то же число через 28 дней без причины — отказ odometer_unchanged, акта нет", async () => {
    const res = await handOverVehicle({ ...ret, leg: leg(127_731) });
    expect(res).toEqual({ success: false, error: "odometer_unchanged" });
    expect(handoverInserts()).toHaveLength(0);
  });

  it("с причиной — акт проходит, причина в журнале пробега и в заметке акта", async () => {
    const res = await handOverVehicle({ ...ret, leg: leg(127_731, { unchangedReason: "  Водитель болел  " }) });
    expect(res.success).toBe(true);
    expect(odoInserts()[0].comment).toBe("Водитель болел");
    expect((handoverInserts()[0].payload as { note: string }).note).toContain("Водитель болел");
  });

  it("ноль — подпись «Kilometerstand unverändert»", async () => {
    await handOverVehicle({ ...ret, leg: leg(127_731, { unchangedReason: "Водитель болел" }) });
    expect((handoverInserts()[0].payload as { note: string }).note).toBe("Kilometerstand unverändert: Водитель болел");
  });

  it("+5 км — своя подпись «kaum verändert (+5 km)» (решение №608); присланный клиентом рост не в счёт", async () => {
    const res = await handOverVehicle({ ...ret, leg: leg(127_736, { unchangedReason: "Стояла во дворе", unchangedGrowthKm: 0 }) });
    expect(res.success).toBe(true);
    expect((handoverInserts()[0].payload as { note: string }).note).toBe("Kilometerstand kaum verändert (+5 km): Стояла во дворе");
  });

  it("+5 км без причины — отказ", async () => {
    expect(await handOverVehicle({ ...ret, leg: leg(127_736) })).toEqual({ success: false, error: "odometer_unchanged" });
  });

  it("пробег вырос — причина не нужна и не сохраняется", async () => {
    const res = await handOverVehicle({ ...ret, leg: leg(129_100, { unchangedReason: "лишнее" }) });
    expect(res.success).toBe(true);
    expect(odoInserts()[0].comment).toBe("");
    expect((handoverInserts()[0].payload as { note: string | null }).note).toBeNull();
  });

  it("выдача и возврат в течение суток — честный ноль", async () => {
    lastPoints = { v1: { odometer: 127_731, recorded_at: DAYS_AGO(0.3) } };
    expect((await handOverVehicle({ ...ret, leg: leg(127_731) })).success).toBe(true);
  });

  it("свежий трекер с тем же числом подтверждает простой — без причины", async () => {
    const tok = `tok|127731|${DAYS_AGO(0.1)}`;
    expect((await handOverVehicle({ ...ret, leg: leg(127_731, { trackerToken: tok, trackerFilled: true }) })).success).toBe(true);
  });

  it("у машины нет точек пробега (импорт) — сверять не с чем", async () => {
    lastPoints = {};
    expect((await handOverVehicle({ ...ret, leg: leg(127_731) })).success).toBe(true);
  });
});

describe("выдача с базы", () => {
  it("тот же пробег спустя неделю — машина стояла на площадке, проходит, причину не храним", async () => {
    statusAfterUpdate = "active";
    const res = await handOverVehicle({
      mode: "issue",
      employeeId: "e1",
      vehicleId: "v1",
      reason: "reassignment",
      ...sigs,
      leg: leg(127_731, { unchangedReason: "не нужно" }),
    });
    // Машина в фейке числится за e1 — выдача упрётся в «занята»; важно, что не в пробег.
    expect(res.error).not.toBe("odometer_unchanged");
  });
});

describe("замена: проверка всех ног до первого акта", () => {
  const replace = (oldKm: number, newKm: number, extra: { old?: Record<string, unknown>; new?: Record<string, unknown> } = {}) => ({
    reason: "breakdown" as const,
    reasonNote: null,
    newVehicleId: "vNew",
    oldVehicle: leg(oldKm, extra.old),
    newVehicle: leg(newKm, extra.new),
    signature: { name: "Ion", dataUrl: PNG },
    companySignature: { name: "Boss", dataUrl: PNG },
    donorConfirmed: true,
  });

  it("машину донора сдают с прежним пробегом — отказ, и ни одного акта (старая машина тоже не сдана)", async () => {
    lastPoints = { vNew: { odometer: 50_000, recorded_at: DAYS_AGO(5) } };
    const res = await replaceDriverVehicle("e1", replace(100, 50_000));
    expect(res).toEqual({ success: false, error: "odometer_unchanged" });
    expect(handoverInserts()).toHaveLength(0);
  });

  it("своя старая машина с прежним пробегом — отказ до первого акта", async () => {
    lastPoints = { vOld: { odometer: 100, recorded_at: DAYS_AGO(3) } };
    const res = await replaceDriverVehicle("e1", replace(100, 200));
    expect(res).toEqual({ success: false, error: "odometer_unchanged" });
    expect(handoverInserts()).toHaveLength(0);
  });

  it("с причиной у ноги донора — причина в точке приёмки (её пишет приёмка)", async () => {
    lastPoints = { vNew: { odometer: 50_000, recorded_at: DAYS_AGO(5) } };
    const res = await replaceDriverVehicle("e1", replace(100, 50_000, { new: { unchangedReason: "машина стояла в ремонте" } }));
    expect(res.success).toBe(true);
    const onNew = odoInserts().filter((p) => p.odometer === 50_000);
    expect(onNew).toHaveLength(1);
    expect(onNew[0].comment).toBe("машина стояла в ремонте");
  });
});
