// Сервисное чтение ремонтов для «Отчётов»: RLS обойдён, поэтому каждый запрос обязан нести
// фильтр по организациям из охвата человека.
import { describe, expect, it } from "vitest";
import { readRepairsForOrgs } from "./repairs-export-server";

type Call = { table: string; filters: [string, string, unknown][] };

function fakeDb(rows: Record<string, unknown[]>) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const call: Call = { table, filters: [] };
      calls.push(call);
      const b: Record<string, unknown> = {};
      for (const op of ["select", "order", "range"]) b[op] = () => b;
      b.in = (col: string, val: unknown) => {
        call.filters.push(["in", col, val]);
        return b;
      };
      b.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows[table] ?? [], error: null });
      return b;
    },
  };
  return { db: db as never, calls };
}

describe("readRepairsForOrgs", () => {
  it("каждый запрос — с фильтром по организациям; суммы без убранных запчастей; отменённые в списке", async () => {
    const { db, calls } = fakeDb({
      repairs: [
        { id: "r1", vehicle_id: "v1", organization_id: "o1", status: "done", labor_cost: 100 },
        { id: "r2", vehicle_id: "v1", organization_id: "o1", status: "cancelled", labor_cost: 50 },
      ],
      vehicles: [{ id: "v1", plate_number: "B-1", make: "Ford", model: "T", year: 2020, organization_id: "o1" }],
      organizations: [{ id: "o1", name: "Depot", location_name: null }],
      repair_parts: [
        { repair_id: "r1", quantity: "2", unit_price: "10.5", removed_at: null, price_known: true },
        { repair_id: "r1", quantity: "1", unit_price: "99", removed_at: "2026-01-01" },
      ],
    });
    const out = await readRepairsForOrgs(db, ["o1"]);
    for (const c of calls.filter((x) => x.table !== "organizations")) {
      expect(c.filters, c.table).toContainEqual(["in", "organization_id", ["o1"]]);
    }
    expect(calls.find((c) => c.table === "organizations")!.filters).toContainEqual(["in", "id", ["o1"]]);
    expect(calls.find((c) => c.table === "repair_parts")!.filters).toContainEqual(["in", "repair_id", ["r1", "r2"]]);
    expect(out.map((r) => [r.id, r.plateNumber, r.locationLabel, r.partsCost, r.total])).toEqual([
      ["r1", "B-1", "Depot", 21, 121],
      ["r2", "B-1", "Depot", 0, 50],
    ]);
  });

  it("пустой охват — пустой ответ, в базу не ходит", async () => {
    const { db, calls } = fakeDb({});
    expect(await readRepairsForOrgs(db, [])).toEqual([]);
    expect(calls).toHaveLength(0);
  });
});
