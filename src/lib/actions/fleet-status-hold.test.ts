// Ручная смена статуса при открытом ремонте (спек 2026-10-11 § 3.7). Пока у машины есть
// незакрытый ремонт, статус держит триггер базы: он молча приводит любой UPDATE к статусу
// ремонта. Без проверки действие записало бы в историю переход, которого не было, и
// сказало «готово». Записывающая заглушка видит, ЧТО действие попыталось записать.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown };
const calls: Call[] = [];
let currentStatus = "at_base";
/** Что вернёт UPDATE ... RETURNING status — то, что оставил триггер. */
let statusAfterUpdate: string | null = "out_of_service";
let openRepairs: unknown[] = [];
let openRepairsThrow = false;

function fakeDb() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select" };
      const builder = {
        select: () => builder,
        insert: (payload: unknown) => { call.op = "insert"; call.payload = payload; return builder; },
        update: (payload: unknown) => { call.op = "update"; call.payload = payload; return builder; },
        eq: () => builder,
        single: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          calls.push(call);
          if (call.op === "update") {
            return resolve({ data: statusAfterUpdate === null ? [] : [{ status: statusAfterUpdate }], error: null });
          }
          if (call.op === "insert") return resolve({ data: null, error: null });
          return resolve({ data: { status: currentStatus, id: "v1", is_archived: true, assigned_employee_id: null }, error: null });
        },
      };
      return builder;
    },
  };
}

const recompute = vi.fn(async () => {});

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn(), errorResult: (c: string) => c }));
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  recomputeFindingsQuietly: (...a: unknown[]) => (recompute as (...x: unknown[]) => unknown)(...a),
  currentAndPreviousHalves: () => ["2026-H2"],
}));
vi.mock("@/lib/maintenance/query", async (orig) => ({
  ...(await orig<typeof import("@/lib/maintenance/query")>()),
  getVehicleOpenRepairs: async () => {
    if (openRepairsThrow) throw new Error("repairs open: boom");
    return openRepairs;
  },
}));
vi.mock("@/lib/fleet/assignment-server", () => ({ syncVehicleAssignment: vi.fn() }));
vi.mock("@/lib/import/catalog", () => ({ recordVehicleCatalog: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    profile: { locale: "ru" },
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
    isPlatformAdmin: false,
  }),
  hasOrgContext: () => true,
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  editRefusalCode: (_s: unknown, code = "Forbidden") => code,
  canEditModule: () => true,
  isAdmin: () => false,
}));

const { setVehicleStatus, restoreVehicle } = await import("./fleet");

const writes = (op: string, table: string) => calls.filter((c) => c.table === table && c.op === op);

beforeEach(() => {
  calls.length = 0;
  recompute.mockClear();
  currentStatus = "at_base";
  statusAfterUpdate = "out_of_service";
  openRepairs = [];
  openRepairsThrow = false;
});

describe("setVehicleStatus и ремонт, который держит статус", () => {
  it("без ремонта: статус пишется, событие истории — тоже", async () => {
    await setVehicleStatus({ vehicleId: "v1", status: "out_of_service" });
    expect(writes("update", "vehicles")).toHaveLength(1);
    expect(writes("insert", "vehicle_status_events")).toHaveLength(1);
  });

  it("открытый ремонт: отказ до записи, ни UPDATE, ни события", async () => {
    openRepairs = [{ id: "r1" }];
    await expect(setVehicleStatus({ vehicleId: "v1", status: "reserved" })).rejects.toMatchObject({
      digest: "vehicle_status_held_by_repair",
    });
    expect(writes("update", "vehicles")).toHaveLength(0);
    expect(writes("insert", "vehicle_status_events")).toHaveLength(0);
    expect(recompute).not.toHaveBeenCalled();
  });

  it("гонка: ремонт завёлся между проверкой и записью — база вернула другой статус, события нет", async () => {
    statusAfterUpdate = "in_maintenance"; // просили out_of_service, триггер оставил ремонтный
    await expect(setVehicleStatus({ vehicleId: "v1", status: "out_of_service" })).rejects.toMatchObject({
      digest: "vehicle_status_held_by_repair",
    });
    expect(writes("insert", "vehicle_status_events")).toHaveLength(0);
    expect(recompute).not.toHaveBeenCalled();
  });

  it("UPDATE ничего не вернул (отказ политики) — не «готово»", async () => {
    statusAfterUpdate = null;
    await expect(setVehicleStatus({ vehicleId: "v1", status: "out_of_service" })).rejects.toMatchObject({
      digest: "errNoRightsHere",
    });
    expect(writes("insert", "vehicle_status_events")).toHaveLength(0);
  });
});

describe("setVehicleStatus: сбой чтения ремонтов", () => {
  it("rpc упал — отказ кодом из словаря, записи нет", async () => {
    openRepairsThrow = true;
    await expect(setVehicleStatus({ vehicleId: "v1", status: "reserved" })).rejects.toMatchObject({ digest: "errSaveFailed" });
    expect(writes("update", "vehicles")).toHaveLength(0);
  });
});

describe("restoreVehicle и ремонт, который держит статус", () => {
  it("событие истории несёт статус, прочитанный из UPDATE, а не запрошенный at_base", async () => {
    statusAfterUpdate = "out_of_service";
    const r = await restoreVehicle("v1");
    expect(r).toEqual({ ok: true });
    const [ev] = writes("insert", "vehicle_status_events");
    expect(ev.payload).toMatchObject({ new_status: "out_of_service", event_type: "restored" });
  });

  it("ремонта нет — at_base, как раньше", async () => {
    statusAfterUpdate = "at_base";
    await restoreVehicle("v1");
    const [ev] = writes("insert", "vehicle_status_events");
    expect(ev.payload).toMatchObject({ new_status: "at_base" });
  });
});
