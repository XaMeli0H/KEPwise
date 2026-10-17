import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown>;
const state = {
  tables: {} as Record<string, Row[]>,
  inserts: [] as Row[],
  insertError: null as { message: string } | null,
  from: vi.fn(),
};

function builder(table: string) {
  const filters: [string, unknown][] = [];
  const rows = () =>
    (state.tables[table] ?? []).filter((r) =>
      filters.every(([c, v]) => (Array.isArray(v) ? v.includes(r[c]) : r[c] === v)),
    );
  const b: Record<string, unknown> = {
    select: () => b,
    eq: (c: string, v: unknown) => (filters.push([c, v]), b),
    in: (c: string, v: unknown) => (filters.push([c, v]), b),
    insert: (row: Row) => {
      state.inserts.push(row);
      return Promise.resolve({ error: state.insertError });
    },
    range: (from: number) => Promise.resolve({ data: from === 0 ? rows() : [], error: null }),
    order: () => b,
    maybeSingle: () => Promise.resolve({ data: rows()[0] ?? null, error: null }),
    then: (ok: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(ok),
  };
  return b;
}

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (t: string) => {
      state.from(t);
      return builder(t);
    },
  }),
}));

process.env.SUPABASE_SERVICE_ROLE_KEY = "test-key";

import { signSnapshot } from "@/lib/telematics/odometer-snapshot";
import { loadOdometerTraces, writeOdometerTrace } from "./odometer-trace-server";

const base = { orgId: "o1", vehicleId: "v1", process: "handover" as const, recordId: "r1", recordedBy: "u1" };

beforeEach(() => {
  state.tables = {
    vehicles: [{ id: "v1", organization_id: "o1" }],
    organizations: [{ id: "o1", parent_id: null }],
  };
  state.inserts = [];
  state.insertError = null;
  state.from.mockClear();
});

describe("writeOdometerTrace", () => {
  it("верный токен, filled и равное число — telematics", async () => {
    const token = signSnapshot("v1", { km: 5000, at: "2026-10-17T10:00:00Z" });
    await writeOdometerTrace({ ...base, odometer: 5000, token, filled: true });
    expect(state.inserts[0]).toMatchObject({
      source: "telematics", telematics_km: 5000, telematics_at: "2026-10-17T10:00:00Z", odometer: 5000,
      organization_id: "o1", process: "handover", record_id: "r1",
    });
  });

  it("испорченный токен — manual без telematics_km", async () => {
    await writeOdometerTrace({ ...base, odometer: 5000, token: "bad.token", filled: true });
    expect(state.inserts[0]).toMatchObject({ source: "manual", telematics_km: null, telematics_at: null });
  });

  it("filled по умолчанию false — manual", async () => {
    const token = signSnapshot("v1", { km: 5000, at: "2026-10-17T10:00:00Z" });
    await writeOdometerTrace({ ...base, odometer: 5000, token });
    expect(state.inserts[0]).toMatchObject({ source: "manual", telematics_km: 5000 });
  });

  it("ошибка insert не бросает", async () => {
    state.insertError = { message: "nope" };
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await expect(writeOdometerTrace({ ...base, odometer: 1 })).resolves.toBeUndefined();
    err.mockRestore();
  });

  it("машина чужой компании — без записи", async () => {
    state.tables.vehicles = [{ id: "v1", organization_id: "o2" }];
    state.tables.organizations = [
      { id: "o1", parent_id: null },
      { id: "o2", parent_id: null },
    ];
    const err = vi.spyOn(console, "error").mockImplementation(() => {});
    await writeOdometerTrace({ ...base, odometer: 1 });
    expect(state.inserts).toHaveLength(0);
    expect(err).toHaveBeenCalled();
    err.mockRestore();
  });

  it("машина другой локации той же компании — запись есть", async () => {
    state.tables.vehicles = [{ id: "v1", organization_id: "o2" }];
    state.tables.organizations = [
      { id: "o1", parent_id: "root" },
      { id: "o2", parent_id: "root" },
    ];
    await writeOdometerTrace({ ...base, odometer: 1 });
    expect(state.inserts).toHaveLength(1);
  });
});

describe("loadOdometerTraces", () => {
  it("пусто — без запроса", async () => {
    expect((await loadOdometerTraces("handover", [])).size).toBe(0);
    expect((await loadOdometerTraces([], ["r1"])).size).toBe(0);
    expect(state.from).not.toHaveBeenCalled();
  });

  it("ключ process:recordId", async () => {
    state.tables.odometer_reading_traces = [
      { process: "repair_open", record_id: "r1", source: "telematics", telematics_km: 10, telematics_at: "t" },
    ];
    const m = await loadOdometerTraces(["repair_open", "repair_finish"], ["r1"]);
    expect(m.get("repair_open:r1")).toEqual({ source: "telematics", telematicsKm: 10, telematicsAt: "t" });
  });
});
