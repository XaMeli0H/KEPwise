// vehicle_costs_summary и fuel_trends: топливо берётся из заправок головной организации и
// считается тем же расчётом, что досье машины (спек 2026-10-11, решение 12). Расчёт
// (monthlyFuelByVehicle, fuelConsumption) здесь настоящий — подменены только чтения.
import { describe, it, expect, vi, beforeEach } from "vitest";

type Call = { table: string; filters: [string, ...unknown[]][] };
const calls: Call[] = [];
let tables: Record<string, { data: Record<string, unknown>[] | null; error: { message: string } | null }> = {};

/** Цепочка запроса: запоминает фильтры; `in("vehicle_id", ids)` применяет к заготовленным строкам. */
function query(table: string) {
  const call: Call = { table, filters: [] };
  calls.push(call);
  const chain: Record<string, unknown> = {};
  for (const m of ["select", "eq", "neq", "is", "not", "order", "range", "in", "gte"]) {
    chain[m] = (...a: unknown[]) => {
      call.filters.push([m, ...a]);
      return chain;
    };
  }
  chain.then = (resolve: (v: unknown) => unknown) => {
    const t = tables[table] ?? { data: [], error: null };
    const byVehicle = call.filters.find((f) => f[0] === "in" && f[1] === "vehicle_id");
    const data = byVehicle && t.data ? t.data.filter((r) => (byVehicle[2] as string[]).includes(r.vehicle_id as string)) : t.data;
    return resolve({ data, error: t.error });
  };
  return chain;
}

vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ from: (t: string) => query(t) }) }));
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({
  fuelHeadOf: async () => "head",
  // Локации компании — граница чтения журнала пробега (как у аудита и досье).
  fuelCompanyOrgIds: async () => ["head", "depot"],
}));
vi.mock("@/lib/fuel-audit/month-server", () => ({ loadMonthViews: vi.fn(), auditStartMonth: vi.fn() }));
vi.mock("@/lib/i18n/datetime", async (orig) => ({
  ...(await orig<typeof import("@/lib/i18n/datetime")>()),
  todayIn: () => "2026-10-11",
}));

import { executeReadTool } from "./execute";

const tx = (vehicle_id: string, local: string, liters: number, product = "diesel", net_amount: number | null = null) => ({
  vehicle_id, occurred_local: local, occurred_at: `${local}:00+02:00`, liters, product, net_amount,
});
/** Показание в местную полночь дня: на границе месяца километры делятся без интерполяции. */
const point = (vehicle_id: string, day: string, odometer: number) => ({
  vehicle_id, odometer, recorded_at: `${day}T00:00:00+02:00`, source: "manual",
});

beforeEach(() => {
  calls.length = 0;
  tables = {
    vehicles: {
      data: [
        { id: "v1", fleet_number: "KEP-01", plate_number: "B-KW 1", current_odometer: 103000, year: 2022, fuel_type: "diesel" },
        { id: "v2", fleet_number: "KEP-02", plate_number: "B-KW 2", current_odometer: 500, year: 2024, fuel_type: "electric" },
      ],
      error: null,
    },
    repairs: { data: [], error: null },
    repair_parts: { data: [], error: null },
    fuel_transactions: {
      data: [
        // v1: выписки только за август и сентябрь, а журнал пробега — с 2023 года.
        tx("v1", "2026-08-10T08:00", 80, "diesel", 120),
        tx("v1", "2026-08-25T08:00", 70, "diesel", null),
        tx("v1", "2026-09-10T08:00", 60, "diesel", 90.1),
        tx("v1", "2026-09-25T08:00", 90, "diesel", 135),
        tx("v1", "2026-09-12T08:00", 10, "adblue", 8),
        // v2: заправки есть, показаний пробега нет.
        tx("v2", "2026-09-05T08:00", 200, "electric", null),
        // Машина другой локации компании: в голове лежит, в ответ не идёт.
        tx("чужая-локация", "2026-09-05T08:00", 999, "diesel", 999),
      ],
      error: null,
    },
    vehicle_odometer_entries: {
      data: [
        point("v1", "2023-01-10", 1000),
        point("v1", "2026-08-01", 100000),
        point("v1", "2026-09-01", 101500),
        point("v1", "2026-10-01", 103000),
      ],
      error: null,
    },
    fuel_entries: { data: [], error: null },
  };
});

describe("vehicle_costs_summary — топливо по заправкам", () => {
  it("читает заправки головы, без аннулированных и только своих машин; журнал и машины — своей локации", async () => {
    await executeReadTool("vehicle_costs_summary", {}, "depot");
    const txCall = calls.find((c) => c.table === "fuel_transactions");
    expect(txCall?.filters).toContainEqual(["eq", "organization_id", "head"]);
    expect(txCall?.filters).toContainEqual(["is", "voided_at", null]);
    expect(txCall?.filters).toContainEqual(["in", "vehicle_id", ["v1", "v2"]]);
    expect(calls.find((c) => c.table === "vehicles")?.filters).toContainEqual(["eq", "organization_id", "depot"]);
    // Старый месячный учёт читается только своей локации и только как запас для месяцев без заправок.
    expect(calls.find((c) => c.table === "fuel_entries")?.filters).toContainEqual(["eq", "organization_id", "depot"]);
    // Журнал пробега — по локациям компании: точки машины, переехавшей из другого депо, тоже нужны.
    const fuelOdo = calls.filter((c) => c.table === "vehicle_odometer_entries")
      .filter((c) => c.filters.some((f) => f[0] === "in" && f[1] === "organization_id"));
    expect(fuelOdo.length).toBeGreaterThan(0);
    for (const c of fuelOdo) expect(c.filters).toContainEqual(["in", "organization_id", ["head", "depot"]]);
  });

  it("длинный журнал и два месяца выписок: расход — только по этим месяцам, а не литры на весь пробег", async () => {
    const r = await executeReadTool("vehicle_costs_summary", {}, "depot");
    expect(r.ok).toBe(true);
    const rows = (r as { ok: true; json: Record<string, unknown>[] }).json;
    const v1 = rows.find((x) => x.fleet === "KEP-01");
    expect(v1).toMatchObject({
      kmTracked: 102000, // весь журнал: 1000 → 103000
      fuelLiters: 300, // 80 + 70 + 60 + 90; AdBlue в литры топлива не идёт
      fuelNetAmount: 353.1, // 120 + 90.1 + 135 + 8: заправка без цены суммы не даёт
      fuelKm: 3000, // август 1500 + сентябрь 1500
      fuelPer100km: 10, // 300 л на 3000 км
    });
    // Прежний расчёт дал бы 300 / 102000 × 100 ≈ 0,3 л/100 км.
    expect(v1?.fuelPer100km).not.toBeCloseTo(0.3, 1);
    expect(JSON.stringify(rows)).not.toContain("999");
  });

  it("нет показаний пробега — расхода нет (null), литры есть; нет цен — суммы нет (null), а не ноль", async () => {
    const r = await executeReadTool("vehicle_costs_summary", {}, "depot");
    const rows = (r as { ok: true; json: Record<string, unknown>[] }).json;
    expect(rows.find((x) => x.fleet === "KEP-02")).toMatchObject({
      fuelLiters: 200, fuelNetAmount: null, fuelKm: null, fuelPer100km: null, kmTracked: null,
    });
  });

  it("заправки не прочитались — ошибка инструмента, а не нули", async () => {
    tables.fuel_transactions = { data: null, error: { message: "permission denied" } };
    const r = await executeReadTool("vehicle_costs_summary", {}, "depot");
    expect(r).toEqual({ ok: false, error: "fuel: permission denied" });
  });
});

describe("fuel_trends — по заправкам, старые месяцы — из прежнего учёта", () => {
  type Trend = { vehicle: string; unit: string; months: Record<string, unknown>[] };
  const trendsOf = (r: unknown) => (r as { ok: true; json: { trends: Trend[] } }).json.trends;

  it("ряд основного топлива: литры, км и расход по заправкам; AdBlue в ряд не идёт", async () => {
    const r = await executeReadTool("fuel_trends", { months: 3 }, "depot");
    expect(r.ok).toBe(true);
    const v1 = trendsOf(r).find((t) => t.vehicle === "KEP-01");
    expect(v1?.months.map((m) => m.periodMonth)).toEqual(["2026-08", "2026-09"]);
    expect(v1?.months[0]).toMatchObject({ liters: 150, km: 1500, lPer100: 10, source: "transactions", deltaPct: null });
    expect(v1?.months[1]).toMatchObject({ liters: 150, km: 1500, lPer100: 10, source: "transactions", deltaPct: 0 });
    // Электромашина без показаний: месяц есть, расхода нет; единица — кВт·ч.
    const v2 = trendsOf(r).find((t) => t.vehicle === "KEP-02");
    expect(v2?.unit).toBe("kWh");
    expect(v2?.months).toEqual([expect.objectContaining({ periodMonth: "2026-09", liters: 200, km: null, lPer100: null })]);
  });

  it("чтения ограничены: голова, свои машины, окно с запасом; месяц без заправок — из прежнего учёта", async () => {
    tables.fuel_entries = {
      data: [
        { vehicle_id: "v1", period_month: "2026-06-01", odometer: 98000, liters: 140 },
        { vehicle_id: "v1", period_month: "2026-07-01", odometer: 100000, liters: 190 },
        // За август есть заправки — строка учёта за этот месяц не нужна и в ряд не идёт.
        { vehicle_id: "v1", period_month: "2026-08-01", odometer: 101500, liters: 777 },
      ],
      error: null,
    };
    const r = await executeReadTool("fuel_trends", { months: 4, vehicle: "KEP-01" }, "depot");
    const txCall = calls.find((c) => c.table === "fuel_transactions");
    expect(txCall?.filters).toContainEqual(["eq", "organization_id", "head"]);
    expect(txCall?.filters).toContainEqual(["is", "voided_at", null]);
    expect(txCall?.filters).toContainEqual(["in", "vehicle_id", ["v1"]]);
    // Окно — июль…октябрь; заправки читаются с запасом 62 дня до 1 июля.
    expect(txCall?.filters).toContainEqual(["gte", "occurred_local", "2026-04-30T00:00"]);
    expect(calls.find((c) => c.table === "fuel_entries")?.filters).toContainEqual(["gte", "period_month", "2026-06-01"]);

    const trends = trendsOf(r);
    expect(trends).toHaveLength(1);
    expect(trends[0].months.map((m) => [m.periodMonth, m.source])).toEqual([
      ["2026-07", "entries"],
      ["2026-08", "transactions"],
      ["2026-09", "transactions"],
    ]);
    // Июль — из прежнего учёта: 190 л на 2000 км (98000 → 100000).
    expect(trends[0].months[0]).toMatchObject({ liters: 190, km: 2000, lPer100: 9.5 });
    expect(JSON.stringify(trends)).not.toContain("777");
  });

  it("заправки не прочитались — ошибка, а не пустая динамика", async () => {
    tables.fuel_transactions = { data: null, error: { message: "permission denied" } };
    expect(await executeReadTool("fuel_trends", {}, "depot")).toEqual({ ok: false, error: "fuel: permission denied" });
  });
});
