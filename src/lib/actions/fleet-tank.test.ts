// Объём бака в форме машины (спек 2026-10-12-tank-liters-to-kepgeo): границы
// против опечаток, отправка в KEPgeo и пересчёт открытых периодов аудита.
// Записывающая заглушка видит, ЧТО действие попыталось записать и кого позвало.
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { VehicleFormInput } from "./fleet";

type Call = { table: string; op: string; payload?: Record<string, unknown> };
const calls: Call[] = [];
/** Машина в базе до правки. */
let before: { current_odometer: number; tank_liters: number | null; fuel_type: string; vehicle_class: string } = {
  current_odometer: 1000,
  tank_liters: null,
  fuel_type: "diesel",
  vehicle_class: "N1",
};

function fakeDb() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select" };
      const builder = {
        select: () => builder,
        insert: (payload: Record<string, unknown>) => { call.op = "insert"; call.payload = payload; return builder; },
        update: (payload: Record<string, unknown>) => { call.op = "update"; call.payload = payload; return builder; },
        eq: () => builder,
        single: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          calls.push(call);
          if (call.op === "update") return resolve({ data: [{ id: "v1" }], error: null });
          if (call.op === "insert") return resolve({ data: { id: "v-new" }, error: null });
          return resolve({ data: before, error: null });
        },
      };
      return builder;
    },
  };
}

const sync = vi.fn<(...a: unknown[]) => Promise<Record<string, unknown>>>(async () => ({ state: "done", pushed: 1, refused: 0, failed: 0 }));
const recompute = vi.fn<(...a: unknown[]) => Promise<void>>(async () => {});

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn(), errorResult: (c: string) => c }));
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  recomputeFindingsQuietly: (...a: unknown[]) => recompute(...a),
  currentAndPreviousHalves: () => ["2026-10-H1"],
}));
vi.mock("@/lib/telematics/kepgeo-tank-sync", async (orig) => ({
  ...(await orig<typeof import("@/lib/telematics/kepgeo-tank-sync")>()),
  syncTankLiters: (...a: unknown[]) => sync(...a),
}));
vi.mock("@/lib/fleet/assignment-server", () => ({ syncVehicleAssignment: vi.fn() }));
vi.mock("@/lib/import/catalog", () => ({ recordVehicleCatalog: vi.fn() }));
vi.mock("@/lib/tours/resolve", () => ({ findOrCreateTour: vi.fn() }));
vi.mock("@/lib/fleet/odometer-point", async (orig) => ({
  ...(await orig<typeof import("@/lib/fleet/odometer-point")>()),
  needsOdometerPoint: () => false,
  insertOdometerPoint: vi.fn(),
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    email: "anna@firma.de",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  canEditModule: () => true,
  isAdmin: () => false,
}));

const { createVehicle, updateVehicle } = await import("./fleet");

const writes = (op: string) => calls.filter((c) => c.table === "vehicles" && c.op === op);
const form = (over: Partial<VehicleFormInput>): VehicleFormInput => ({
  plate_number: "KW BL 400",
  vehicle_type: "van",
  vehicle_class: "N1",
  make: "Mercedes-Benz",
  model: "Sprinter",
  current_odometer: 1000,
  last_service_odometer: 0,
  service_interval_km: 15000,
  status: "at_base",
  fuel_type: "diesel",
  ...over,
} as VehicleFormInput);

beforeEach(() => {
  calls.length = 0;
  sync.mockClear();
  recompute.mockClear();
  sync.mockImplementation(async () => ({ state: "done", pushed: 1, refused: 0, failed: 0 }));
  before = { current_odometer: 1000, tank_liters: null, fuel_type: "diesel", vehicle_class: "N1" };
});

describe("updateVehicle и объём бака", () => {
  it("опечатка «7» вместо «70» — отказ до записи", async () => {
    expect(await updateVehicle("v1", form({ tank_liters: 7 }))).toEqual({ ok: false, error: "tankRangeLight" });
    expect(writes("update")).toHaveLength(0);
    expect(sync).not.toHaveBeenCalled();
  });

  it("лишний ноль у фургона — отказ, у грузовика то же число проходит", async () => {
    expect((await updateVehicle("v1", form({ tank_liters: 700 }))).error).toBe("tankRangeLight");
    expect((await updateVehicle("v1", form({ tank_liters: 700, vehicle_class: "N3" }))).ok).toBe(true);
  });

  it("старое значение из импорта вне границ не мешает сохранить другую правку", async () => {
    before.tank_liters = 4;
    const res = await updateVehicle("v1", form({ tank_liters: 4, model: "Sprinter 317" }));
    expect(res.ok).toBe(true);
    expect(writes("update")).toHaveLength(1);
    expect(sync).not.toHaveBeenCalled();
  });

  it("новый объём пишется, уходит в KEPgeo одной этой машиной и пересчитывает аудит", async () => {
    const res = await updateVehicle("v1", form({ tank_liters: 71 }));
    expect(res).toEqual({ ok: true, id: "v1", tankPending: false });
    expect(writes("update")[0].payload).toMatchObject({ tank_liters: 71 });
    expect(sync).toHaveBeenCalledWith("org-1", { vehicleId: "v1", actor: { userId: "u1", email: "anna@firma.de" } });
    expect(recompute).toHaveBeenCalledTimes(1);
  });

  it("объём не дошёл до KEPgeo — машина сохранена, а форма об этом узнаёт", async () => {
    sync.mockImplementation(async () => ({ state: "error", message: "timeout" }));
    expect(await updateVehicle("v1", form({ tank_liters: 71 }))).toEqual({ ok: true, id: "v1", tankPending: true });
    expect(writes("update")).toHaveLength(1);
  });

  it("на машине нет трекера — слать некуда, и это не «не дошло»", async () => {
    sync.mockImplementation(async () => ({ state: "untracked" }));
    expect((await updateVehicle("v1", form({ tank_liters: 71 }))).tankPending).toBe(false);
  });

  it("стёртое поле уходит в базу как null и забирает объём из KEPgeo", async () => {
    before.tank_liters = 71;
    await updateVehicle("v1", form({ tank_liters: null }));
    expect(writes("update")[0].payload).toMatchObject({ tank_liters: null });
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("форма электромобиля ключ не шлёт — объём в базе не трогаем", async () => {
    before = { ...before, tank_liters: 71, fuel_type: "electric" };
    await updateVehicle("v1", form({ fuel_type: "electric" }));
    expect(writes("update")[0].payload).not.toHaveProperty("tank_liters");
    expect(sync).not.toHaveBeenCalled();
  });

  it("смена топлива на электро — KEPgeo узнаёт сразу, даже если объём не трогали", async () => {
    before.tank_liters = 71;
    await updateVehicle("v1", form({ fuel_type: "electric" }));
    expect(sync).toHaveBeenCalledTimes(1);
  });

  it("правка без объёма и без смены топлива KEPgeo не дёргает", async () => {
    before.tank_liters = 71;
    await updateVehicle("v1", form({ tank_liters: 71, model: "Sprinter 317" }));
    expect(sync).not.toHaveBeenCalled();
    expect(recompute).not.toHaveBeenCalled();
  });
});

describe("createVehicle и объём бака", () => {
  it("объём вне границ — отказ до вставки", async () => {
    expect(await createVehicle(form({ tank_liters: 7 }))).toEqual({ ok: false, error: "tankRangeLight" });
    expect(writes("insert")).toHaveLength(0);
  });

  it("машина с объёмом: вставка и отправка", async () => {
    const res = await createVehicle(form({ tank_liters: 71 }));
    expect(res).toMatchObject({ ok: true, id: "v-new", tankPending: false });
    expect(writes("insert")[0].payload).toMatchObject({ tank_liters: 71 });
    expect(sync).toHaveBeenCalledWith("org-1", { vehicleId: "v-new", actor: { userId: "u1", email: "anna@firma.de" } });
  });

  it("машина без объёма KEPgeo не дёргает", async () => {
    await createVehicle(form({}));
    expect(sync).not.toHaveBeenCalled();
  });
});
