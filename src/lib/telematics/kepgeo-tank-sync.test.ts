// Объём бака → KEPgeo: шлюзы и база вокруг сверки (спек
// 2026-10-12-tank-liters-to-kepgeo). Логика плана проверена в kepgeo-tank.test.ts;
// здесь — кому вообще можно ходить в KEPgeo, откуда берётся подключение у депо
// и что происходит с машиной, которую карта ещё не сшила с трекером.
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  orgs: [] as { id: string; parent_id: string | null; is_demo: boolean }[],
  conn: null as { provider: string; enabled: boolean; config: { baseUrl: string } } | null,
  flag: true,
  positions: [] as { vehicle_id: string | null; external_id: string; organization_id: string }[],
  vehicles: [] as { id: string; tank_liters: number | null; fuel_type: string; is_archived: boolean; organization_id: string }[],
  positionSyncs: 0,
  /** Синк точек не смог сходить в KEPgeo: он не бросает, а отвечает `ok: false`. */
  positionSyncFails: false,
  /** Таблица, чтение которой база отказала. */
  failTable: null as string | null,
  /** Что синк точек «сошьёт», когда его позовут. */
  stitchOnSync: null as { vehicle_id: string; external_id: string; organization_id: string } | null,
}));

vi.mock("@/lib/supabase/admin", () => {
  type Filter = { op: string; key: string; value: unknown };
  const pass = (row: Record<string, unknown>, filters: Filter[]) =>
    filters.every((f) => {
      if (f.op === "eq") return row[f.key] === f.value;
      if (f.op === "in") return (f.value as unknown[]).includes(row[f.key]);
      if (f.op === "notNull") return row[f.key] != null;
      return true;
    });
  const rowsOf = (table: string): Record<string, unknown>[] => {
    if (table === "organizations") return db.orgs;
    if (table === "telematics_connections") return db.conn ? [{ ...db.conn, organization_id: "company" }] : [];
    if (table === "vehicle_positions") return db.positions;
    if (table === "vehicles") return db.vehicles;
    return [];
  };
  const from = (table: string) => {
    const filters: Filter[] = [];
    const q = {
      select: () => q,
      eq: (key: string, value: unknown) => (filters.push({ op: "eq", key, value }), q),
      in: (key: string, value: unknown) => (filters.push({ op: "in", key, value }), q),
      not: (key: string) => (filters.push({ op: "notNull", key, value: null }), q),
      order: () => q,
      range: () => q,
      maybeSingle: async () => ({ data: rowsOf(table).find((r) => pass(r, filters)) ?? null, error: null }),
      then: (resolve: (v: { data: unknown[] | null; error: { message: string } | null }) => unknown) =>
        resolve(
          db.failTable === table
            ? { data: null, error: { message: "boom" } }
            : { data: rowsOf(table).filter((r) => pass(r, filters)), error: null },
        ),
    };
    return q;
  };
  return { createAdminClient: () => ({ from, rpc: async () => ({ data: ["company", "depot"], error: null }) }) };
});

vi.mock("./positions-query", () => ({ kepgeoEnabledFor: async () => db.flag }));
vi.mock("./positions-sync", () => ({
  syncOrgPositions: async () => {
    db.positionSyncs += 1;
    if (db.positionSyncFails) return { ok: false, written: 0, message: "KEPgeo: keine Antwort (Timeout)" };
    if (db.stitchOnSync) db.positions.push(db.stitchOnSync);
    return { ok: true, written: 0, message: "" };
  },
}));
vi.mock("./sync-server", () => ({
  parseCreds: async () => ({ apiKey: "firm-key" }),
  trimMessage: (e: unknown) => (e instanceof Error ? e.message : String(e)),
}));

import { syncTankLiters, tankSyncLanded } from "./kepgeo-tank-sync";

/** Двойник `/v1`: помнит, что спросили и что прислали. */
function stubKepgeo(vehicles: unknown[], putStatus = 200) {
  const calls: { method: string; url: string; body: unknown; actor: string | null }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit) => {
    const headers = init.headers as Record<string, string>;
    calls.push({ method: init.method ?? "GET", url, body: init.body ? JSON.parse(String(init.body)) : undefined, actor: headers["x-actor"] ?? null });
    const body = init.method === "GET" ? { vehicles } : putStatus === 409 ? { reason: "bad-passport" } : {};
    const status = init.method === "GET" ? 200 : putStatus;
    return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });
  });
  return calls;
}

beforeEach(() => {
  vi.unstubAllGlobals();
  db.orgs = [
    { id: "company", parent_id: null, is_demo: false },
    { id: "depot", parent_id: "company", is_demo: false },
  ];
  db.conn = { provider: "kepgeo", enabled: true, config: { baseUrl: "https://geo-api.kepwise.de" } };
  db.flag = true;
  db.positions = [{ vehicle_id: "v1", external_id: "veh_1", organization_id: "depot" }];
  db.vehicles = [{ id: "v1", tank_liters: 71, fuel_type: "diesel", is_archived: false, organization_id: "depot" }];
  db.positionSyncs = 0;
  db.positionSyncFails = false;
  db.failTable = null;
  db.stitchOnSync = null;
});

describe("кому можно ходить в KEPgeo", () => {
  it("флаг платформы выключен — не ходим", async () => {
    db.flag = false;
    const calls = stubKepgeo([]);
    expect(await syncTankLiters("company")).toEqual({ state: "off" });
    expect(calls).toHaveLength(0);
  });
  it("демо-компания — не ходим: сервер от имени демо к провайдеру не обращается", async () => {
    db.orgs[0].is_demo = true;
    const calls = stubKepgeo([]);
    expect(await syncTankLiters("company")).toEqual({ state: "off" });
    expect(calls).toHaveLength(0);
  });
  it("подключение выключено или не KEPgeo — не ходим", async () => {
    const calls = stubKepgeo([]);
    db.conn = { provider: "kepgeo", enabled: false, config: { baseUrl: "x" } };
    expect(await syncTankLiters("company")).toEqual({ state: "off" });
    db.conn = null;
    expect(await syncTankLiters("company")).toEqual({ state: "off" });
    expect(calls).toHaveLength(0);
  });
});

describe("сверка", () => {
  it("машина депо уходит через подключение компании-родителя", async () => {
    const calls = stubKepgeo([{ id: "veh_1" }]);
    const outcome = await syncTankLiters("depot", { vehicleId: "v1", actor: { userId: "u1", email: "a@b.de" } });
    expect(outcome).toEqual({ state: "done", pushed: 1, refused: 0, failed: 0 });
    expect(calls[1]).toMatchObject({ method: "PUT", url: "https://geo-api.kepwise.de/v1/vehicles/veh_1", body: { tankLiters: 71 }, actor: "u1|a@b.de" });
    expect(tankSyncLanded(outcome)).toBe(true);
  });
  it("без человека за действием подписывается сама сверка", async () => {
    const calls = stubKepgeo([{ id: "veh_1" }]);
    await syncTankLiters("company");
    expect(calls[1].actor).toBe("kepwise-tank-sync|system@kepwise.de");
  });
  it("машина ещё не сшита — сначала синк точек, потом отправка", async () => {
    db.positions = [];
    db.stitchOnSync = { vehicle_id: "v1", external_id: "veh_1", organization_id: "company" };
    const calls = stubKepgeo([{ id: "veh_1" }]);
    expect(await syncTankLiters("company", { vehicleId: "v1" })).toEqual({ state: "done", pushed: 1, refused: 0, failed: 0 });
    expect(db.positionSyncs).toBe(1);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });
  it("после импорта весь парк сверяется после свежего синка точек", async () => {
    db.positions = [];
    db.stitchOnSync = { vehicle_id: "v1", external_id: "veh_1", organization_id: "company" };
    const calls = stubKepgeo([{ id: "veh_1" }]);
    expect(await syncTankLiters("company", { stitchFirst: true })).toEqual({ state: "done", pushed: 1, refused: 0, failed: 0 });
    expect(db.positionSyncs).toBe(1);
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(1);
  });
  it("на машине нет трекера — слать некуда, и это не ошибка", async () => {
    db.positions = [];
    const calls = stubKepgeo([]);
    const outcome = await syncTankLiters("company", { vehicleId: "v1" });
    expect(outcome).toEqual({ state: "untracked" });
    expect(tankSyncLanded(outcome)).toBe(true);
    expect(calls).toHaveLength(0);
  });
  it("сшить не удалось, потому что KEPgeo не ответил, — это «не дошло», а не «нет трекера»", async () => {
    db.positions = [];
    db.positionSyncFails = true;
    stubKepgeo([]);
    const outcome = await syncTankLiters("company", { vehicleId: "v1" });
    expect(outcome.state).toBe("error");
    expect(tankSyncLanded(outcome)).toBe(false);
  });
  it("база не отдала машины — это ошибка сверки, а не «нечего слать»", async () => {
    db.failTable = "vehicles";
    const calls = stubKepgeo([{ id: "veh_1", tankLiters: 71, tankLitersFrom: "link" }]);
    const outcome = await syncTankLiters("company");
    expect(outcome.state).toBe("error");
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });
  it("база не отдала сшивку — тоже ошибка", async () => {
    db.failTable = "vehicle_positions";
    stubKepgeo([]);
    expect((await syncTankLiters("company")).state).toBe("error");
  });
  it("машины читаются в пределах организаций компании, а не по одному только номеру", async () => {
    // Сшивка на миг может указывать на машину, уже переданную другой фирме.
    db.vehicles = [{ id: "v1", tank_liters: 71, fuel_type: "diesel", is_archived: false, organization_id: "stranger" } as never];
    const calls = stubKepgeo([{ id: "veh_1" }]);
    expect(await syncTankLiters("company")).toEqual({ state: "done", pushed: 0, refused: 0, failed: 0 });
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });
  it("машина в архиве в сверку не попадает", async () => {
    db.vehicles[0].is_archived = true;
    const calls = stubKepgeo([{ id: "veh_1" }]);
    expect(await syncTankLiters("company")).toEqual({ state: "done", pushed: 0, refused: 0, failed: 0 });
    expect(calls.filter((c) => c.method === "PUT")).toHaveLength(0);
  });
  it("отказ KEPgeo виден в исходе — форма скажет, что объём не дошёл", async () => {
    stubKepgeo([{ id: "veh_1" }], 409);
    const outcome = await syncTankLiters("company", { vehicleId: "v1" });
    expect(outcome).toEqual({ state: "done", pushed: 0, refused: 1, failed: 0 });
    expect(tankSyncLanded(outcome)).toBe(false);
  });
  it("KEPgeo недоступен — исход «ошибка», а не исключение наружу", async () => {
    vi.stubGlobal("fetch", async () => {
      throw new Error("connect ECONNREFUSED");
    });
    const outcome = await syncTankLiters("company");
    expect(outcome.state).toBe("error");
    expect(tankSyncLanded(outcome)).toBe(false);
  });
});
