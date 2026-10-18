// Выгрузка жалоб под служебным ключом (право «Отчёты» без claims): имена водителей не через
// complaint_people_names (у служебного ключа нет вошедшего — функция отдала бы ноль строк),
// а прямо из employees, в локациях компании (финальное ревью 14.10, п. 3).
import { describe, expect, it, vi } from "vitest";

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => { throw new Error("no session client in test"); } }));
vi.mock("@/lib/auth/authors", () => ({ authorNames: async () => new Map<string, string>() }));

import { getComplaints } from "./query";
import { getEmployeeNamesDirect } from "./people-server";

type Call = { table: string; filters: [string, string, unknown][] };

function fakeDb(tables: Record<string, Record<string, unknown>[]>) {
  const calls: Call[] = [];
  const rpc = vi.fn(async () => ({ data: [], error: null }));
  const from = (table: string) => {
    const call: Call = { table, filters: [] };
    calls.push(call);
    const self: Record<string, unknown> = {};
    for (const m of ["select", "order", "range", "gte", "lte"]) self[m] = () => self;
    self.eq = (k: string, v: unknown) => (call.filters.push(["eq", k, v]), self);
    self.in = (k: string, v: unknown) => (call.filters.push(["in", k, v]), self);
    self.then = (resolve: (v: unknown) => unknown) => {
      let rows = tables[table] ?? [];
      for (const [op, k, v] of call.filters) {
        rows = rows.filter((r) => (op === "eq" ? r[k] === v : (v as unknown[]).includes(r[k])));
      }
      return resolve({ data: rows, error: null });
    };
    return self;
  };
  return { db: { from, rpc } as never, calls, rpc };
}

const EMPLOYEES = [
  { id: "d1", organization_id: "nord", full_name: "Dora Driver" },
  { id: "d2", organization_id: "sued", full_name: "Sven Süd" },
  { id: "fx", organization_id: "fremd", full_name: "Fremd Person" },
];

describe("getEmployeeNamesDirect", () => {
  it("читает только в локациях компании и только по нужным id", async () => {
    const { db, calls } = fakeDb({ employees: EMPLOYEES });
    const names = await getEmployeeNamesDirect(db, ["nord", "sued"], ["d1", "d2", "fx", "d1", ""]);
    expect([...names.entries()]).toEqual([
      ["d1", "Dora Driver"],
      ["d2", "Sven Süd"],
    ]);
    expect(calls[0].filters).toContainEqual(["in", "organization_id", ["nord", "sued"]]);
  });

  it("без id и без локаций запросов нет", async () => {
    const { db, calls } = fakeDb({ employees: EMPLOYEES });
    expect((await getEmployeeNamesDirect(db, ["nord"], [])).size).toBe(0);
    expect((await getEmployeeNamesDirect(db, [], ["d1"])).size).toBe(0);
    expect(calls).toHaveLength(0);
  });
});

describe("getComplaints для выгрузки служебным ключом", () => {
  const complaints = [
    { id: "c1", organization_id: "nord", driver_id: "d1", recorded_by: "u", occurred_on: "2026-10-01", value: 0, status: "open", kind: "damage", client_tour_no: "" },
    { id: "c2", organization_id: "nord", driver_id: "d2", recorded_by: "u", occurred_on: "2026-10-02", value: 0, status: "open", kind: "damage", client_tour_no: "" },
  ];

  it("serviceNameOrgIds: имена из employees, функция базы не зовётся", async () => {
    const { db, rpc } = fakeDb({ complaints, employees: EMPLOYEES });
    const rows = await getComplaints("nord", null, db, { strict: true, serviceNameOrgIds: ["nord", "sued"] });
    expect(rows.map((r) => r.driverName).sort()).toEqual(["Dora Driver", "Sven Süd"]);
    expect(rpc).not.toHaveBeenCalled();
  });

  it("без serviceNameOrgIds — прежний путь через complaint_people_names", async () => {
    const { db, rpc } = fakeDb({ complaints, employees: EMPLOYEES });
    await getComplaints("nord", null, db, { strict: true });
    expect(rpc).toHaveBeenCalledWith("complaint_people_names", expect.anything());
  });
});
