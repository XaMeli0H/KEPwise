import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = { tables: {} as Record<string, Row[]>, from: vi.fn(), fail: false };

function builder(table: string) {
  const filters: [string, unknown][] = [];
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push([c, v]), b),
    in: (c: string, v: unknown) => (filters.push([c, v]), b),
    not: () => b,
    is: () => b,
    gte: () => b,
    order: () => b,
    range: (from: number) => Promise.resolve(res(from)),
    then: (ok: (v: unknown) => unknown) => Promise.resolve(res(0)).then(ok),
  };
  const rows = () =>
    (state.tables[table] ?? []).filter((r) =>
      filters.every(([c, v]) => !Array.isArray(v) || !(c in r) || v.includes(r[c])),
    );
  const res = (from: number) =>
    state.fail
      ? { data: null, error: { message: "boom" } }
      : { data: from === 0 ? rows() : [], error: null };
  return b;
}

vi.mock("@/lib/personnel/sick-notes-server", () => ({
  companyOrgIdsOf: async () => ["o1", "o2"],
}));

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      state.from(t);
      return builder(t);
    },
  }),
}));

process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

import { loadOdometerPrefills, loadTrackerOdometers } from "./odometer-prefill-server";
import { verifySnapshot } from "./odometer-snapshot";

const ORG = { id: "o1" };

beforeEach(() => {
  state.tables = {};
  state.from.mockClear();
  state.fail = false;
});

describe("loadTrackerOdometers", () => {
  it("пустой список — без запросов", async () => {
    expect((await loadTrackerOdometers(ORG, [])).size).toBe(0);
    expect(state.from).not.toHaveBeenCalled();
  });

  it("позиция свежее точки журнала — берётся позиция", async () => {
    state.tables.vehicle_positions = [
      { organization_id: "o1", vehicle_id: "v1", odometer_km: 1200, fixed_at: "2026-10-17T10:00:00Z", last_update_at: null, fetched_at: "x" },
    ];
    state.tables.vehicle_odometer_entries = [
      { organization_id: "o1", vehicle_id: "v1", odometer: 1100, recorded_at: "2026-10-17T08:00:00Z" },
    ];
    expect((await loadTrackerOdometers(ORG, ["v1"])).get("v1")).toEqual({ km: 1200, at: "2026-10-17T10:00:00Z" });
  });

  it("точка журнала свежее — берётся точка", async () => {
    state.tables.vehicle_positions = [
      { organization_id: "o1", vehicle_id: "v1", odometer_km: 1200, fixed_at: "2026-10-17T08:00:00Z", last_update_at: null, fetched_at: "x" },
    ];
    state.tables.vehicle_odometer_entries = [
      { organization_id: "o1", vehicle_id: "v1", odometer: 1250, recorded_at: "2026-10-17T10:00:00Z" },
    ];
    expect((await loadTrackerOdometers(ORG, ["v1"])).get("v1")).toEqual({ km: 1250, at: "2026-10-17T10:00:00Z" });
  });

  it("позиция без vehicle_id не участвует", async () => {
    state.tables.vehicle_positions = [
      { vehicle_id: null, odometer_km: 1200, fixed_at: "2026-10-17T10:00:00Z", last_update_at: null, fetched_at: "x" },
    ];
    expect((await loadTrackerOdometers(ORG, ["v1"])).size).toBe(0);
  });

  it("строки чужой компании не возвращаются", async () => {
    state.tables.vehicle_positions = [
      { organization_id: "foreign", vehicle_id: "v1", odometer_km: 1200, fixed_at: "2026-10-17T10:00:00Z", last_update_at: null, fetched_at: "x" },
    ];
    state.tables.vehicle_odometer_entries = [
      { organization_id: "foreign", vehicle_id: "v1", odometer: 1300, recorded_at: "2026-10-17T10:00:00Z" },
    ];
    expect((await loadTrackerOdometers(ORG, ["v1"])).size).toBe(0);
  });

  it("показание 0 игнорируется", async () => {
    state.tables.vehicle_positions = [
      { organization_id: "o1", vehicle_id: "v1", odometer_km: 0, fixed_at: "2026-10-17T10:00:00Z", last_update_at: null, fetched_at: "x" },
    ];
    expect((await loadTrackerOdometers(ORG, ["v1"])).size).toBe(0);
  });

  it("сбой чтения — пустая Map без исключения", async () => {
    state.fail = true;
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    expect((await loadTrackerOdometers(ORG, ["v1"])).size).toBe(0);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });
});

describe("loadOdometerPrefills", () => {
  it("ниже текущего — skip, токен есть; +6000 — jump", async () => {
    state.tables.vehicle_positions = [
      { organization_id: "o1", vehicle_id: "a", odometer_km: 900, fixed_at: "2026-10-17T10:00:00Z", last_update_at: null, fetched_at: "x" },
      { organization_id: "o1", vehicle_id: "b", odometer_km: 7000, fixed_at: "2026-10-17T10:00:00Z", last_update_at: null, fetched_at: "x" },
    ];
    const r = await loadOdometerPrefills(ORG, [
      { id: "a", currentOdometer: 1000 },
      { id: "b", currentOdometer: 1000 },
      { id: "c", currentOdometer: 1 },
    ]);
    expect(r.a.decision).toBe("skip");
    expect(verifySnapshot(r.a.token, "a")?.km).toBe(900);
    expect(r.b.decision).toBe("jump");
    expect(r.c).toBeUndefined();
  });
});
