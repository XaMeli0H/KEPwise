// Отказы трекера при передаче машины (решение C): график ночной блокировки и живая
// ссылка знает только Telematic. Не смогли спросить — отказ `tracker_check_failed`
// (закрыто по умолчанию), трекера нет — отказов трекера нет.
import { beforeEach, describe, expect, it, vi } from "vitest";

let positions: { external_id: string }[] = [];
let positionsError: { message: string } | null = null;
let conn: { provider: string; enabled: boolean; config: unknown } | null = null;
let kepgeoOn = true;
let scheduleBody: unknown = { schedule: null, running: true };
let scheduleThrows = false;
let shares: { key: string; url: string; expiresAt: string; by: string }[] = [];
let sharesThrow = false;
const calls: string[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const b = {
        select: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: table === "telematics_connections" ? conn : null, error: null }),
        then: (resolve: (r: unknown) => unknown) =>
          resolve(table === "vehicle_positions" ? { data: positionsError ? null : positions, error: positionsError } : { data: [], error: null }),
      };
      return b;
    },
    rpc: async () => {
      throw new Error("rpc must not be called through the admin client");
    },
  }),
}));
vi.mock("@/lib/telematics/positions-query", () => ({ kepgeoEnabledFor: async () => kepgeoOn }));
vi.mock("@/lib/telematics/sync-server", () => ({ parseCreds: async () => ({ apiKey: "k" }) }));
vi.mock("@/lib/telematics/kepgeo", () => ({
  createKepgeoCall: () => async (method: string, path: string) => {
    calls.push(`${method} ${path}`);
    if (scheduleThrows) throw new Error("Timeout");
    return { status: 200, body: scheduleBody as Record<string, unknown> };
  },
  createKepgeoCommands: () => ({
    listShares: async (ext: string) => {
      calls.push(`shares ${ext}`);
      if (sharesThrow) throw new Error("503");
      return shares;
    },
  }),
}));

const { trackerBlockers } = await import("./tracker-check-server");

const session = {
  userId: "u1",
  email: "u@x.de",
  organization: { id: "org-a" },
  company: { id: "comp-a" },
} as unknown as Parameters<typeof trackerBlockers>[0];
const NOW = new Date("2026-10-07T12:00:00Z");

beforeEach(() => {
  positions = [{ external_id: "veh_7" }];
  positionsError = null;
  conn = { provider: "kepgeo", enabled: true, config: { baseUrl: "https://t" } };
  kepgeoOn = true;
  scheduleBody = { schedule: null, running: true };
  scheduleThrows = false;
  shares = [];
  sharesThrow = false;
  calls.length = 0;
});

describe("trackerBlockers", () => {
  it("трекера нет — отказов нет, Telematic не спрашиваем", async () => {
    positions = [];
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("трекер без графика и без ссылок — отказов нет", async () => {
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
    expect(calls).toEqual(["GET /v1/vehicles/veh_7/schedule", "shares veh_7"]);
  });

  it("стоит график ночной блокировки — tracker_lock_schedule", async () => {
    scheduleBody = { schedule: { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] }, running: true };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_lock_schedule"]);
  });

  it("живая ссылка — tracker_live_link; истёкшая — нет", async () => {
    shares = [{ key: "k1", url: "", expiresAt: "2026-10-07T13:00:00Z", by: "" }];
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_live_link"]);
    shares = [{ key: "k1", url: "", expiresAt: "2026-10-07T11:00:00Z", by: "" }];
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
  });

  it("ссылка без понятного срока считается живой (закрыто по умолчанию)", async () => {
    shares = [{ key: "k1", url: "", expiresAt: "", by: "" }];
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_live_link"]);
  });

  it("Telematic не ответил на график — tracker_check_failed", async () => {
    scheduleThrows = true;
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
  });

  it("список ссылок не прочитался — tracker_check_failed", async () => {
    sharesThrow = true;
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
  });

  it("точки не прочитались — tracker_check_failed", async () => {
    positionsError = { message: "db down" };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
  });

  it("трекер есть, а KEPgeo выключен или не подключён — спросить нельзя, tracker_check_failed", async () => {
    kepgeoOn = false;
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
    kepgeoOn = true;
    conn = null;
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
    conn = { provider: "geotab", enabled: true, config: {} };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
  });
});
