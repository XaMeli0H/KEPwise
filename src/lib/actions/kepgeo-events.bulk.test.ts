// Массовое «Задать/Убрать график» (QA 30.09): в строку журнала каждой машины
// пишется её ПРЕЖНИЙ график, прочитанный с сервера до команды, — иначе после
// массовой правки не видно, что было стёрто.
import { beforeEach, describe, expect, it, vi } from "vitest";

const call = vi.fn();
const ctx = {
  session: { organization: { id: "org1", timezone: "Europe/Berlin" }, userId: "u1", email: "anna@x.de", profile: { full_name: "Anna" } },
  connOrgId: "org1",
  call,
};
vi.mock("@/lib/telematics/kepgeo-guard", () => ({
  firmContext: async () => ctx,
  kepgeoOrgIds: () => ["org1"],
  logged: vi.fn(),
  scopePositions: vi.fn(),
  toActionError: (e: unknown) => e,
}));
vi.mock("@/lib/telematics/kepgeo", () => ({ createKepgeoCommands: vi.fn() }));
vi.mock("@/lib/telematics/sync-server", () => ({ parseCreds: vi.fn(), trimMessage: (e: unknown) => String(e instanceof Error ? e.message : e) }));
const finishCommandLog = vi.fn(async () => true);
vi.mock("@/lib/telematics/kepgeo-log", () => ({ finishCommandLog: (...a: unknown[]) => finishCommandLog(...(a as [])) }));

const rows = [
  { organization_id: "org1", external_id: "veh_1", plate: "B-KW 1", vehicle_id: "v1", lat: 0, lon: 0 },
  { organization_id: "org1", external_id: "veh_2", plate: "B-KW 2", vehicle_id: "v2", lat: 0, lon: 0 },
];
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) =>
      table === "vehicle_positions"
        ? { select: () => ({ in: async () => ({ data: rows }) }) }
        : {
            insert: (list: { external_id: string }[]) => ({
              select: async () => ({ data: list.map((r) => ({ id: `log_${r.external_id}`, external_id: r.external_id })), error: null }),
            }),
          },
  }),
}));

const { saveSchedules } = await import("./kepgeo-events");

const messages = () => Object.fromEntries(finishCommandLog.mock.calls.map((c) => [(c as unknown[])[1], (c as unknown[])[3]]));

beforeEach(() => vi.clearAllMocks());

describe("журнал массовой правки графика", () => {
  it("прежний график каждой машины читается с сервера до PUT и попадает в строку", async () => {
    call.mockImplementation(async (method: string) =>
      method === "GET"
        ? { status: 200, body: { running: true, schedules: [{ vehicleId: "veh_1", schedule: { enabled: true, tz: "Europe/Berlin", workFrom: "07:00", workUntil: "19:00", workDays: [1, 2, 3] } }] } }
        : { status: 200, body: { running: true, results: [{ vehicleId: "veh_1", ok: true }, { vehicleId: "veh_2", ok: true }] } },
    );
    await saveSchedules(["veh_1", "veh_2"], { workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] });
    expect(call.mock.calls.map((c) => c[0])).toEqual(["GET", "PUT"]);
    const m = messages();
    expect(m.log_veh_1).toMatch(/^set 06:00-20:00 d=12345 .*; was 07:00-19:00 d=123$/);
    expect(m.log_veh_2).toMatch(/; was none$/);
  });

  it("снятие тоже помнит прежний; не прочиталось — «was unknown», команда не сорвана", async () => {
    call.mockImplementation(async (method: string) => {
      if (method === "GET") throw new Error("read window");
      return { status: 200, body: { running: true, results: [{ vehicleId: "veh_1", ok: false, reason: "upstream" }] } };
    });
    const r = await saveSchedules(["veh_1"], null);
    expect(r.results[0]).toMatchObject({ vehicleId: "veh_1", ok: false });
    expect(messages().log_veh_1).toBe("cleared (bulk 1); was unknown: upstream");
  });
});
