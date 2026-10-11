// vehicle_costs_summary: топливо берётся из заправок головной организации, а не из
// старого месячного учёта (спек 2026-10-11, решение 12).
import { describe, it, expect, vi, beforeEach } from "vitest";

type Call = { table: string; filters: [string, ...unknown[]][] };
const calls: Call[] = [];
let tables: Record<string, { data: unknown[] | null; error: { message: string } | null }> = {};

/** Цепочка запроса: запоминает фильтры и отдаёт заготовленные строки таблицы. */
function query(table: string) {
  const call: Call = { table, filters: [] };
  calls.push(call);
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "is", "not", "order", "range", "in", "gte"]) {
    chain[m] = (...a: unknown[]) => {
      call.filters.push([m, ...a]);
      return chain;
    };
  }
  chain.then = (resolve: (v: unknown) => unknown) => resolve(tables[table] ?? { data: [], error: null });
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({ fuelHeadOf: async () => "head" }));
vi.mock("@/lib/fuel-audit/month-server", () => ({ loadMonthViews: vi.fn(), auditStartMonth: vi.fn() }));

import { executeReadTool } from "./execute";

beforeEach(() => {
  calls.length = 0;
  tables = {
    vehicles: {
      data: [
        { id: "v1", fleet_number: "KEP-01", plate_number: "B-KW 1", current_odometer: 11000, year: 2022, fuel_type: "diesel" },
        { id: "v2", fleet_number: "KEP-02", plate_number: "B-KW 2", current_odometer: 500, year: 2024, fuel_type: "electric" },
      ],
      error: null,
    },
    repairs: { data: [], error: null },
    repair_parts: { data: [], error: null },
    fuel_transactions: {
      data: [
        { vehicle_id: "v1", product: "diesel", liters: 60.5, net_amount: 90.1 },
        { vehicle_id: "v1", product: "diesel", liters: 39.5, net_amount: null },
        { vehicle_id: "v1", product: "adblue", liters: 10, net_amount: 8 },
        { vehicle_id: "v2", product: "electric", liters: 200, net_amount: null },
        { vehicle_id: "чужая-локация", product: "diesel", liters: 999, net_amount: 999 },
      ],
      error: null,
    },
    vehicle_odometer_entries: {
      data: [
        { vehicle_id: "v1", odometer: 10000 },
        { vehicle_id: "v1", odometer: 11000 },
      ],
      error: null,
    },
  };
});

describe("vehicle_costs_summary — топливо по заправкам", () => {
  it("читает заправки головы, без аннулированных; месячный учёт не трогает", async () => {
    await executeReadTool("vehicle_costs_summary", {}, "depot");
    expect(calls.some((c) => c.table === "fuel_entries")).toBe(false);
    const tx = calls.find((c) => c.table === "fuel_transactions");
    expect(tx?.filters).toContainEqual(["eq", "organization_id", "head"]);
    expect(tx?.filters).toContainEqual(["is", "voided_at", null]);
    // Машины и журнал — по-прежнему своей локации.
    expect(calls.find((c) => c.table === "vehicles")?.filters).toContainEqual(["eq", "organization_id", "depot"]);
  });

  it("литры — основного топлива машины, сумма — по заправкам с ценой, расход — на километры журнала", async () => {
    const r = await executeReadTool("vehicle_costs_summary", {}, "depot");
    expect(r.ok).toBe(true);
    const rows = (r as { ok: true; json: Record<string, unknown>[] }).json;
    expect(rows.find((x) => x.fleet === "KEP-01")).toMatchObject({
      fuelLiters: 100, // 60.5 + 39.5; AdBlue в литры топлива не идёт
      fuelNetAmount: 98.1, // 90.1 + 8: заправка без цены суммы не даёт
      kmTracked: 1000,
      fuelPer100km: 10,
    });
    // Ни у одной заправки нет цены — суммы нет (null), а не ноль.
    expect(rows.find((x) => x.fleet === "KEP-02")).toMatchObject({ fuelLiters: 200, fuelNetAmount: null, fuelPer100km: null });
    expect(JSON.stringify(rows)).not.toContain("999");
  });

  it("заправки не прочитались — ошибка инструмента, а не нули", async () => {
    tables.fuel_transactions = { data: null, error: { message: "permission denied" } };
    const r = await executeReadTool("vehicle_costs_summary", {}, "depot");
    expect(r).toEqual({ ok: false, error: "fuel: permission denied" });
  });
});
