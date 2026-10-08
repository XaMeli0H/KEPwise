// Отказы трекера при передаче машины (решение C): график ночной блокировки и живая
// ссылка знает только Telematic. Не смогли спросить — отказ `tracker_check_failed`
// (закрыто по умолчанию), трекера нет — отказов трекера нет.
import { beforeEach, describe, expect, it, vi } from "vitest";

let positions: { external_id: string; organization_id: string }[] = [];
let companyOrgs: string[] | null = ["org-a"];
const companyOrgCalls: string[] = [];
let positionsError: { message: string } | null = null;
let conn: { provider: string; enabled: boolean; config: unknown } | null = null;
let kepgeoOn = true;
let scheduleStatus = 200;
let scheduleBody: unknown = { schedule: null, running: true };
let scheduleThrows = false;
let sharesStatus = 200;
let sharesBody: unknown = { shares: [] };
const calls: string[] = [];
const positionFilters: Record<string, unknown>[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const filters: Record<string, unknown> = {};
      if (table === "vehicle_positions") positionFilters.push(filters);
      const b = {
        select: () => b,
        eq: (col: string, v: unknown) => {
          filters[col] = v;
          return b;
        },
        in: (col: string, v: unknown) => {
          filters[col] = v;
          return b;
        },
        maybeSingle: async () => ({ data: table === "telematics_connections" ? conn : null, error: null }),
        then: (resolve: (r: unknown) => unknown) =>
          resolve(
            table === "vehicle_positions"
              ? {
                  data: positionsError
                    ? null
                    : positions.filter((p) => ((filters.organization_id as string[]) ?? []).includes(p.organization_id)),
                  error: positionsError,
                }
              : { data: [], error: null },
          ),
      };
      return b;
    },
    rpc: async () => {
      throw new Error("rpc must not be called through the admin client");
    },
  }),
}));
vi.mock("@/lib/linked/company-orgs-server", () => ({
  companyOrgIdsServer: async (companyId: string) => {
    companyOrgCalls.push(companyId);
    if (!companyOrgs) throw new Error("db down");
    return companyOrgs;
  },
}));
vi.mock("@/lib/telematics/positions-query", () => ({ kepgeoEnabledFor: async () => kepgeoOn }));
vi.mock("@/lib/telematics/sync-server", () => ({ parseCreds: async () => ({ apiKey: "k" }) }));
vi.mock("@/lib/telematics/kepgeo", () => ({
  // Как настоящий вызов: на 409/504 НЕ бросает, отдаёт статус и тело.
  createKepgeoCall: () => async (method: string, path: string) => {
    calls.push(`${method} ${path}`);
    if (path.endsWith("/schedule")) {
      if (scheduleThrows) throw new Error("Timeout");
      return { status: scheduleStatus, body: scheduleBody as Record<string, unknown> | null };
    }
    return { status: sharesStatus, body: sharesBody as Record<string, unknown> | null };
  },
}));

const { trackerBlockers } = await import("./tracker-check-server");

const session = {
  userId: "u1",
  email: "u@x.de",
  organization: { id: "org-a" },
  company: { id: "comp-a" },
} as unknown as Parameters<typeof trackerBlockers>[0];
const NOW = new Date("2026-10-07T12:00:00Z");

const SCHEDULE = { enabled: true, tz: "Europe/Berlin", workFrom: "06:00", workUntil: "20:00", workDays: [1, 2, 3, 4, 5] };

beforeEach(() => {
  positions = [{ external_id: "veh_7", organization_id: "org-a" }];
  companyOrgs = ["comp-a", "org-a", "org-a2"];
  companyOrgCalls.length = 0;
  positionsError = null;
  conn = { provider: "kepgeo", enabled: true, config: { baseUrl: "https://t" } };
  kepgeoOn = true;
  scheduleStatus = 200;
  scheduleBody = { schedule: null, running: true };
  scheduleThrows = false;
  sharesStatus = 200;
  sharesBody = { shares: [] };
  calls.length = 0;
  positionFilters.length = 0;
});

describe("trackerBlockers", () => {
  it("трекера нет — отказов нет, Telematic не спрашиваем", async () => {
    positions = [];
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("трекер без графика и без ссылок — отказов нет", async () => {
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
    expect(calls).toEqual(["GET /v1/vehicles/veh_7/schedule", "GET /v1/vehicles/veh_7/shares"]);
  });

  it("стоит график ночной блокировки — tracker_lock_schedule", async () => {
    scheduleBody = { schedule: SCHEDULE, running: true };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_lock_schedule"]);
    scheduleBody = { schedule: { ...SCHEDULE, enabled: false }, running: true };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
  });

  it("живая ссылка — tracker_live_link; истёкшая — нет", async () => {
    sharesBody = { shares: [{ key: "k1", url: "", expiresAt: "2026-10-07T13:00:00Z", by: "" }] };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_live_link"]);
    sharesBody = [{ key: "k1", url: "", expiresAt: "2026-10-07T13:00:00Z", by: "" }];
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_live_link"]);
    sharesBody = { shares: [{ key: "k1", url: "", expiresAt: "2026-10-07T11:00:00Z", by: "" }] };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
  });

  it("ссылка без понятного срока считается живой (закрыто по умолчанию)", async () => {
    sharesBody = { shares: [{ key: "k1", url: "", expiresAt: "", by: "" }] };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_live_link"]);
  });

  it("Telematic не ответил на график — tracker_check_failed", async () => {
    scheduleThrows = true;
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
  });

  it("график ответил 504 или 409 (вызов не бросает) — tracker_check_failed, не «графика нет»", async () => {
    scheduleStatus = 504;
    scheduleBody = null;
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
    scheduleStatus = 409;
    scheduleBody = { reason: "busy" };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
  });

  it("график, который не разобрать, или ответ без ключа schedule — tracker_check_failed", async () => {
    for (const body of [
      { schedule: { workFrom: "25:00", workUntil: "06:00", workDays: [1] }, running: true },
      { schedule: "on", running: true },
      { running: true },
      null,
    ]) {
      scheduleBody = body;
      expect(await trackerBlockers(session, "v1", NOW), JSON.stringify(body)).toEqual(["tracker_check_failed"]);
    }
  });

  it("ссылки ответили 504 — tracker_check_failed, не «ссылок нет»", async () => {
    sharesStatus = 504;
    sharesBody = null;
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_check_failed"]);
  });

  it("ссылки не списком — tracker_check_failed, пустоте не верим", async () => {
    for (const body of [{ shares: "none" }, { items: [] }, null, { raw: "<html>" }]) {
      sharesBody = body;
      expect(await trackerBlockers(session, "v1", NOW), JSON.stringify(body)).toEqual(["tracker_check_failed"]);
    }
  });

  it("трекер ищется во всех организациях фирмы машины (список — с сервера по фирме сессии)", async () => {
    await trackerBlockers(session, "v1", NOW);
    expect(companyOrgCalls).toEqual(["comp-a"]);
    expect(positionFilters[0]).toEqual({ organization_id: ["comp-a", "org-a", "org-a2"], vehicle_id: "v1" });
  });

  it("точка трекера ещё под соседней локацией (переезд до синка точек) — Telematic всё равно спрашиваем", async () => {
    positions = [{ external_id: "veh_7", organization_id: "org-a2" }];
    scheduleBody = { schedule: SCHEDULE, running: true };
    expect(await trackerBlockers(session, "v1", NOW)).toEqual(["tracker_lock_schedule"]);
    expect(calls).toContain("GET /v1/vehicles/veh_7/schedule");
  });

  it("точка под чужой фирмой не считается трекером этой машины", async () => {
    positions = [{ external_id: "veh_7", organization_id: "fremd" }];
    expect(await trackerBlockers(session, "v1", NOW)).toEqual([]);
    expect(calls).toEqual([]);
  });

  it("список организаций фирмы не прочитался — tracker_check_failed", async () => {
    companyOrgs = null;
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
