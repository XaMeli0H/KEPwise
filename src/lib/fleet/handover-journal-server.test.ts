// Загрузчик журнала передач машин: путь файла (`withStart`) — держатель на начало периода,
// признак «прочитано не целиком»; путь экрана закрепления не читает.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Res = { data: unknown[] | null; error: { message: string } | null };
const queues = new Map<string, Res[]>();
const calls: string[] = [];
const ok = (data: unknown[]): Res => ({ data, error: null });
const bad: Res = { data: null, error: { message: "boom" } };
const queue = (table: string, ...r: Res[]) => queues.set(table, r);

function chain(table: string) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "gte", "lt", "or", "order"]) c[m] = () => c;
  c.range = () => {
    calls.push(table);
    const q = queues.get(table) ?? [];
    return Promise.resolve(q.length > 1 ? q.shift()! : (q[0] ?? ok([])));
  };
  return c;
}
vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => chain(t) }) }));
const authorNamesChecked = vi.fn();
vi.mock("@/lib/auth/authors", () => ({ authorNamesChecked: (...a: unknown[]) => authorNamesChecked(...a) }));
const loadActOdometerState = vi.fn();
vi.mock("@/lib/fleet/act-odometer", () => ({ loadActOdometerState: (...a: unknown[]) => loadActOdometerState(...a) }));
const periodDriversSpy = vi.fn();
vi.mock("@/lib/fuel-audit/vehicle-drivers", async (orig) => {
  const real = await orig<typeof import("@/lib/fuel-audit/vehicle-drivers")>();
  return { ...real, periodDrivers: (...a: Parameters<typeof real.periodDrivers>) => (periodDriversSpy(...a), real.periodDrivers(...a)) };
});

const { loadVehicleHandoverJournal } = await import("./handover-journal-server");

const P = { orgId: "o1", orgIds: ["o1"], period: { from: "2026-10-01", to: "2026-10-31" }, tz: "Europe/Berlin" };
const handover = {
  id: "h1", vehicle_id: "v1", from_employee_id: null, to_employee_id: "e1", odometer_km: 100, reason: "reassignment",
  reason_note: null, note: null, submitted_at: "2026-10-10T08:00:00Z", created_at: "2026-10-10T07:00:00Z", created_by: "u1",
};
const assignment = (employee_id: string, over: Record<string, unknown> = {}) => ({
  employee_id, vehicle_id: "v1", assigned_at: "2026-09-01T08:00:00Z", released_at: null, start_known: true, ...over,
});

beforeEach(() => {
  vi.clearAllMocks();
  queues.clear();
  calls.length = 0;
  queue("vehicle_handovers", ok([handover]));
  queue("vehicles", ok([{ id: "v1", plate_number: "B-AA 1", is_archived: true }]));
  queue("employees", ok([{ id: "e1", full_name: "Anna" }]));
  queue("vehicle_handover_report_hashes", ok([]));
  queue("vehicle_assignments", ok([]));
  authorNamesChecked.mockResolvedValue({ names: new Map([["u1", "Chef"]]), failed: false });
  loadActOdometerState.mockResolvedValue({ fixes: new Map(), correctable: new Set() });
});

describe("loadVehicleHandoverJournal", () => {
  it("путь экрана (без withStart): закрепления не читает, держателей нет", async () => {
    const j = await loadVehicleHandoverJournal(P);
    expect(calls).not.toContain("vehicle_assignments");
    expect(periodDriversSpy).not.toHaveBeenCalled();
    expect(j!.starts.size).toBe(0);
    expect(j!.events).toHaveLength(1);
  });

  it("withStart: водитель — по закреплению на день ПЕРЕД началом периода; архивная машина помечена", async () => {
    queue("vehicle_assignments", ok([assignment("e2")]));
    queue("employees", ok([{ id: "e1", full_name: "Anna" }]), ok([{ id: "e2", full_name: "Boris" }]));
    const j = await loadVehicleHandoverJournal({ ...P, withStart: true });
    expect(periodDriversSpy.mock.calls[0][2]).toEqual({ from: "2026-09-30", to: "2026-09-30" });
    expect(j!.starts.get("v1")).toEqual({ kind: "driver", employeeId: "e2" });
    expect(j!.employees.get("e2")).toBe("Boris");
    expect(j!.archived.has("v1")).toBe(true);
    expect(j!.incomplete).toBe(false);
  });

  it("withStart: нет закрепления в тот день — депо", async () => {
    queue("vehicle_assignments", ok([assignment("e2", { released_at: "2026-09-10T08:00:00Z" })]));
    const j = await loadVehicleHandoverJournal({ ...P, withStart: true });
    expect(j!.starts.get("v1")).toEqual({ kind: "depot" });
    expect(j!.incomplete).toBe(false);
  });

  it("withStart: закрепления не прочитались — «нет данных», а не «депо»", async () => {
    queue("vehicle_assignments", bad);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const j = await loadVehicleHandoverJournal({ ...P, withStart: true });
    expect(j!.starts.get("v1")).toEqual({ kind: "unknown" });
  });

  it("incomplete: имя держателя не прочиталось", async () => {
    queue("vehicle_assignments", ok([assignment("e2")]));
    queue("employees", ok([{ id: "e1", full_name: "Anna" }]), bad);
    vi.spyOn(console, "error").mockImplementation(() => {});
    const j = await loadVehicleHandoverJournal({ ...P, withStart: true });
    expect(j!.incomplete).toBe(true);
  });

  it("incomplete: исправления пробега не прочитались", async () => {
    loadActOdometerState.mockResolvedValue({ fixes: new Map(), correctable: new Set(), failed: true });
    expect((await loadVehicleHandoverJournal({ ...P, withStart: true }))!.incomplete).toBe(true);
  });

  it("incomplete: имена авторов не прочитались; экран при этом получает журнал как раньше", async () => {
    authorNamesChecked.mockResolvedValue({ names: new Map(), failed: true });
    const j = await loadVehicleHandoverJournal({ ...P, withStart: true });
    expect(j!.incomplete).toBe(true);
    const screen = await loadVehicleHandoverJournal(P);
    expect(screen).not.toBeNull();
    expect(screen!.events).toHaveLength(1);
  });

  it("журнал передач не прочитался — null", async () => {
    queue("vehicle_handovers", bad);
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await loadVehicleHandoverJournal(P)).toBeNull();
  });

  describe("машины без передач в периоде (withStart)", () => {
    const veh = (id: string, over: Record<string, unknown> = {}) => ({
      id, plate_number: `P-${id}`, is_archived: false, created_at: "2026-01-01T00:00:00Z", ...over,
    });
    const eventVehicle = veh("v1", { is_archived: true });
    const asg = (vehicle_id: string, employee_id: string, over: Record<string, unknown> = {}) => ({
      employee_id, vehicle_id, assigned_at: "2026-09-01T08:00:00Z", released_at: null, start_known: true, ...over,
    });

    it("в список входят: живая без передач; архивная с закреплением в периоде. Не входят: с передачей, созданная после периода, архивная без закрепления", async () => {
      queue("vehicles", ok([eventVehicle]), ok([
        eventVehicle,
        veh("v2"),
        veh("v3", { created_at: "2026-11-05T00:00:00Z" }),
        veh("v4", { is_archived: true }),
        veh("v5", { is_archived: true }),
      ]));
      queue("vehicle_assignments", ok([]), ok([asg("v5", "e9"), asg("v2", "e8")]));
      queue("employees", ok([{ id: "e1", full_name: "Anna" }]), ok([{ id: "e8", full_name: "Hans" }, { id: "e9", full_name: "Ida" }]));
      const j = await loadVehicleHandoverJournal({ ...P, withStart: true });
      expect(j!.idle).toEqual([
        { vehicleId: "v2", plate: "P-v2", archived: false, employeeId: "e8" },
        { vehicleId: "v5", plate: "P-v5", archived: true, employeeId: "e9" },
      ]);
      expect(j!.employees.get("e8")).toBe("Hans");
      expect(j!.incomplete).toBe(false);
    });

    it("водитель считается по ВСЕМУ периоду тем же periodDrivers", async () => {
      queue("vehicles", ok([eventVehicle]), ok([eventVehicle, veh("v2")]));
      queue("vehicle_assignments", ok([]), ok([asg("v2", "e8")]));
      await loadVehicleHandoverJournal({ ...P, withStart: true });
      const whole = periodDriversSpy.mock.calls.find((c) => c[2].from === "2026-10-01");
      expect(whole![2]).toEqual({ from: "2026-10-01", to: "2026-10-31" });
      expect(whole![1]).toEqual(["v2"]);
    });

    it("нет закрепления у живой машины — водителя нет (депо)", async () => {
      queue("vehicles", ok([eventVehicle]), ok([eventVehicle, veh("v2")]));
      queue("vehicle_assignments", ok([]), ok([]));
      const j = await loadVehicleHandoverJournal({ ...P, withStart: true });
      expect(j!.idle).toEqual([{ vehicleId: "v2", plate: "P-v2", archived: false, employeeId: null }]);
    });

    it("incomplete: парк, закрепления или имя водителя списка не прочитались", async () => {
      vi.spyOn(console, "error").mockImplementation(() => {});
      queue("vehicles", ok([eventVehicle]), bad);
      expect((await loadVehicleHandoverJournal({ ...P, withStart: true }))!.incomplete).toBe(true);
      queue("vehicles", ok([eventVehicle]), ok([eventVehicle, veh("v2")]));
      queue("vehicle_assignments", ok([]), bad);
      expect((await loadVehicleHandoverJournal({ ...P, withStart: true }))!.incomplete).toBe(true);
      queue("vehicles", ok([eventVehicle]), ok([eventVehicle, veh("v2")]));
      queue("vehicle_assignments", ok([]), ok([asg("v2", "e8")]));
      queue("employees", ok([{ id: "e1", full_name: "Anna" }]), bad);
      expect((await loadVehicleHandoverJournal({ ...P, withStart: true }))!.incomplete).toBe(true);
    });

    it("путь экрана ничего из этого не читает", async () => {
      queue("vehicles", ok([eventVehicle]), ok([eventVehicle, veh("v2")]));
      const j = await loadVehicleHandoverJournal(P);
      expect(calls.filter((c) => c === "vehicles")).toHaveLength(1);
      expect(calls).not.toContain("vehicle_assignments");
      expect(j!.idle).toEqual([]);
    });
  });
});
