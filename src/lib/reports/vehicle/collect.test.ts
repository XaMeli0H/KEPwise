import { describe, expect, it } from "vitest";
import { collectVehicleDossier } from "./collect-server";

// Подделка клиента PostgREST: записывает фильтры каждого запроса (приём из
// src/lib/personnel/release-server.test.ts). Сервисный ключ обходит RLS, поэтому
// граница досье держится только на этих фильтрах — их и проверяем.
type Call = { table: string; filters: [string, string, unknown][] };
type Reply = { data: unknown; error: { message: string } | null };

function fakeDb(vehicleOrg: string | null, reply: (table: string) => Reply = () => ({ data: [], error: null })) {
  const calls: Call[] = [];
  const builder = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const b: Record<string, unknown> = {};
    const chain = (op: string) => (col: string, val: unknown) => { call.filters.push([op, col, val]); return b; };
    Object.assign(b, {
      select: () => b, order: () => b, range: () => b, limit: () => b,
      eq: chain("eq"), neq: chain("neq"), in: chain("in"), is: chain("is"), gte: chain("gte"), lte: chain("lte"),
      lt: chain("lt"), or: (expr: string) => { call.filters.push(["or", "", expr]); return b; },
      not: (col: string, _op: string, val: unknown) => { call.filters.push(["not", col, val]); return b; },
      maybeSingle: async () => ({
        data: table === "vehicles" && vehicleOrg ? { id: "veh", organization_id: vehicleOrg, assigned_employee_id: null, is_archived: false } : null,
        error: null,
      }),
      then: (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(reply(table)).then(res, rej),
    });
    return b;
  };
  return { db: { from: builder, storage: {} } as never, calls };
}

const params = {
  vehicleId: "veh", period: { from: null, to: null }, locale: "de" as const, format: "pdf" as const,
  attachments: "none" as const, showNames: false, sections: [],
};

describe("сборщик досье: граница", () => {
  it("машина вне разрешённых локаций — null, дальше запросов нет", async () => {
    const { db, calls } = fakeDb(null);
    expect(await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params)).toBeNull();
    expect(calls.map((c) => c.table)).toEqual(["vehicles"]);
  });

  it("первый запрос машины ограничен разрешёнными локациями", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params);
    expect(calls[0].table).toBe("vehicles");
    expect(calls[0].filters).toContainEqual(["in", "organization_id", ["org-a"]]);
    expect(calls[0].filters).toContainEqual(["eq", "id", "veh"]);
  });

  it("каждый запрос дочерних таблиц машины несёт организацию", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params);
    const scoped = calls.slice(1).filter((c) => !["organizations", "service_plan_items", "vehicle_service_points"].includes(c.table));
    expect(scoped.length).toBeGreaterThan(10);
    for (const c of scoped) {
      expect(c.filters.some(([, col]) => col === "organization_id"), `${c.table} без organization_id`).toBe(true);
    }
  });

  it("строки машины — по организации самой машины, а не по всем разрешённым", async () => {
    const { db, calls } = fakeDb("org-b");
    await collectVehicleDossier(db, { orgIds: ["org-a", "org-b"], companyId: "org-a" }, params);
    const byVehicle = calls.slice(1).filter((c) => c.filters.some(([op, col]) => op === "eq" && col === "vehicle_id"));
    const vehicleScoped = byVehicle.filter((c) => c.table !== "vehicle_service_points");
    expect(vehicleScoped.length).toBeGreaterThan(8);
    for (const c of vehicleScoped) {
      expect(c.filters, c.table).toContainEqual(["eq", "organization_id", "org-b"]);
    }
  });

  it("регламент — по компании, полисы — по разрешённым локациям", async () => {
    const { db, calls } = fakeDb("org-a");
    await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "co" }, params);
    for (const t of ["service_plan_items", "vehicle_service_points"]) {
      expect(calls.find((c) => c.table === t)?.filters, t).toContainEqual(["eq", "company_id", "co"]);
    }
    expect(calls.find((c) => c.table === "insurance_policies")?.filters).toContainEqual(["in", "organization_id", ["org-a"]]);
  });

  it("ошибка запроса не превращается в пустой раздел", async () => {
    const { db } = fakeDb("org-a", (t) => (t === "repairs" ? { data: null, error: { message: "boom" } } : { data: [], error: null }));
    await expect(collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params)).rejects.toThrow("dossier: repairs: boom");
  });

  it("ошибка поиска машины — ошибка, а не «машина не найдена»", async () => {
    const { db } = fakeDb("org-a");
    const broken = {
      from: (t: string) => {
        const b = (db as unknown as { from: (t: string) => Record<string, unknown> }).from(t);
        return t === "vehicles" ? { ...b, select: () => ({ eq: () => ({ in: () => ({ maybeSingle: async () => ({ data: null, error: { message: "down" } }) }) }) }) } : b;
      },
    } as never;
    await expect(collectVehicleDossier(broken, { orgIds: ["org-a"], companyId: "org-a" }, params)).rejects.toThrow("dossier: vehicles: down");
  });

  it("переезд из журнала обеих локаций — одна строка, а не две", async () => {
    const payload = { from: "org-b", to: "org-a" };
    const { db } = fakeDb("org-a", (t) =>
      t === "audit_log"
        ? { data: [
            { created_at: "2026-09-10T08:00:00.999+00:00", payload },
            { created_at: "2026-09-10T08:00:01.004+00:00", payload },
            { created_at: "2026-09-12T09:00:00+00:00", payload: { from: "org-a", to: "org-b" } },
            { created_at: "2026-09-12T09:00:00.010+00:00", payload: { from: "org-a", to: "org-b" } },
          ], error: null }
        : t === "organizations"
          ? { data: [{ id: "org-a", name: "A", location_name: null, parent_id: null, timezone: "Europe/Berlin" }], error: null }
          : { data: [], error: null });
    const data = await collectVehicleDossier(db, { orgIds: ["org-a"], companyId: "org-a" }, params);
    expect(data?.moves).toEqual([
      { created_at: "2026-09-10T08:00:00.999+00:00", from: "org-b", to: "org-a" },
      { created_at: "2026-09-12T09:00:00+00:00", from: "org-a", to: "org-b" },
    ]);
  });
});
