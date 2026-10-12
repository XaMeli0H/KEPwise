import { describe, expect, it } from "vitest";
import type { ServicePlanItem, VehicleServicePoint } from "@/types/database";
import type { UvvState } from "./logic";
import {
  brokenWithoutRepair,
  capRows,
  equipmentBlock,
  overviewCounts,
  repairRows,
  restockBlock,
  serviceBlock,
  vehicleSubLabel,
  type OvRepair,
  type OvVehicle,
} from "./overview";

const TODAY = "2026-10-12";

function vehicle(id: string, over: Partial<OvVehicle> = {}): OvVehicle {
  return {
    vehicleId: id,
    plateNumber: `B-KW ${id}`,
    fleetNumber: "",
    organizationId: "org-1",
    locationLabel: "Nord",
    make: "Mercedes-Benz",
    model: "Sprinter",
    year: 2020,
    currentOdometer: 100_000,
    status: "active",
    is_archived: false,
    ...over,
  };
}

function repair(id: string, over: Partial<OvRepair> = {}): OvRepair {
  return { id, vehicle_id: "v1", status: "new", description: "Bremsen", recorded_at: "2026-10-12T08:00:00Z", ...over };
}

function planItem(id: string, over: Partial<ServicePlanItem> = {}): ServicePlanItem {
  return {
    id,
    company_id: "c",
    make: "Mercedes-Benz",
    model: "Sprinter",
    make_key: "mercedesbenz",
    model_key: "sprinter",
    title: `Punkt ${id}`,
    title_key: id,
    icon: "oil" as ServicePlanItem["icon"],
    year_from: null,
    year_to: null,
    interval_km: 20_000,
    interval_months: null,
    archived_at: null,
    created_at: "",
    updated_at: "",
    ...over,
  };
}

function point(vehicleId: string, itemId: string, over: Partial<VehicleServicePoint> = {}): VehicleServicePoint {
  return {
    company_id: "c",
    vehicle_id: vehicleId,
    item_id: itemId,
    last_done_odometer: 90_000,
    last_done_on: "2026-01-01",
    set_by_repair_id: null,
    skipped_at: null,
    skip_reason: "",
    created_at: "",
    updated_at: "",
    ...over,
  };
}

describe("vehicleSubLabel", () => {
  it("номер парка и локация — только когда локаций больше одной", () => {
    expect(vehicleSubLabel(vehicle("1", { fleetNumber: "12" }), false)).toBe("№ 12");
    expect(vehicleSubLabel(vehicle("1", { fleetNumber: "12" }), true)).toBe("№ 12 · Nord");
    expect(vehicleSubLabel(vehicle("1"), false)).toBe("");
  });
});

describe("repairRows", () => {
  const vehicles = [vehicle("v1"), vehicle("v2", { organizationId: "org-2", locationLabel: "Süd", fleetNumber: "7" })];

  it("только открытые; «В работе» выше «Новых», внутри этапа — давно открытые сверху", () => {
    const rows = repairRows(
      [
        repair("new-old", { recorded_at: "2026-09-01T08:00:00Z" }),
        repair("done", { status: "done" }),
        repair("cancelled", { status: "cancelled" }),
        repair("work-fresh", { status: "in_progress", recorded_at: "2026-10-11T08:00:00Z" }),
        repair("work-old", { status: "in_progress", recorded_at: "2026-08-12T08:00:00Z", vehicle_id: "v2" }),
        repair("new-fresh"),
      ],
      vehicles,
      TODAY,
    );
    expect(rows.map((r) => r.id)).toEqual(["work-old", "work-fresh", "new-old", "new-fresh"]);
  });

  it("возраст и порог — как в списке ремонтов: с 14 дней «давно»", () => {
    const rows = repairRows(
      [
        repair("a", { recorded_at: "2026-09-28T08:00:00Z" }),
        repair("b", { recorded_at: "2026-09-29T08:00:00Z" }),
        repair("c"),
      ],
      vehicles,
      TODAY,
    );
    expect(rows.map((r) => [r.id, r.days, r.stale])).toEqual([
      ["a", 14, true],
      ["b", 13, false],
      ["c", 0, false],
    ]);
  });

  it("подпись машины: госномер, № парка и локация при нескольких локациях; архивная машина остаётся", () => {
    const rows = repairRows(
      [repair("a", { vehicle_id: "v2" }), repair("b", { vehicle_id: "gone" })],
      [...vehicles, vehicle("gone", { is_archived: true, plateNumber: "B-OLD 1" })],
      TODAY,
    );
    expect(rows[0]).toMatchObject({ plate: "B-KW v2", sub: "№ 7 · Süd", stage: "new", description: "Bremsen" });
    expect(rows[1].plate).toBe("B-OLD 1");
  });
});

describe("brokenWithoutRepair", () => {
  it("неархивные «Сломана» и «На ремонте» без открытого ремонта", () => {
    const vehicles = [
      vehicle("ok"),
      vehicle("broken", { status: "out_of_service" }),
      vehicle("manual", { status: "in_maintenance" }),
      vehicle("has-new", { status: "out_of_service" }),
      vehicle("has-work", { status: "in_maintenance" }),
      vehicle("archived", { status: "out_of_service", is_archived: true }),
      vehicle("closed", { status: "out_of_service" }),
    ];
    const repairs = [
      repair("r1", { vehicle_id: "has-new" }),
      repair("r2", { vehicle_id: "has-work", status: "in_progress" }),
      repair("r3", { vehicle_id: "closed", status: "done" }),
      repair("r4", { vehicle_id: "closed", status: "cancelled" }),
    ];
    expect(brokenWithoutRepair(vehicles, repairs).map((v) => [v.vehicleId, v.status])).toEqual([
      ["broken", "out_of_service"],
      ["manual", "in_maintenance"],
      ["closed", "out_of_service"],
    ]);
  });
});

describe("overviewCounts", () => {
  it("плитки считают тем же, чем блоки", () => {
    const counts = overviewCounts(
      [repair("a"), repair("b"), repair("c", { status: "in_progress" }), repair("d", { status: "done" })],
      [vehicle("v1"), vehicle("x", { status: "out_of_service" })],
    );
    expect(counts).toEqual({ fresh: 2, inProgress: 1, broken: 1 });
  });
});

describe("restockBlock", () => {
  const item = (id: string, balance: number, min: number, over: Record<string, unknown> = {}) => ({
    id,
    name: `Teil ${id}`,
    part_number: "",
    unit: "pcs" as const,
    min_quantity: min,
    balance,
    lastUnitPrice: null,
    lastSupplier: "",
    ...over,
  });

  it("минус, затем ноль, затем по доле остатка от минимума; в наличии — мимо", () => {
    const b = restockBlock([
      item("half", 5, 10),
      item("ok", 10, 10),
      item("zero", 0, 4),
      item("minus", -1, 0),
      item("tenth", 1, 10),
      item("no-min", 0, 0),
    ]);
    expect(b.rows.map((r) => r.id)).toEqual(["minus", "zero", "tenth", "half"]);
    expect(b.rows[0].mismatch).toBe(true);
    expect(b.rows[1].mismatch).toBe(false);
  });

  it("цена и поставщик — те же поля, что на складе", () => {
    const b = restockBlock([item("a", 1, 3, { lastUnitPrice: 12.5, lastSupplier: "ATU", part_number: "A-1" })]);
    expect(b.rows[0]).toMatchObject({ lastUnitPrice: 12.5, lastSupplier: "ATU", partNumber: "A-1", balance: 1, min: 3 });
  });

  it("пусто: «всё в наличии» только когда минимум задан хотя бы у одной позиции", () => {
    expect(restockBlock([]).empty).toBe("no_minimums");
    expect(restockBlock([item("a", 5, 0)]).empty).toBe("no_minimums");
    expect(restockBlock([item("a", 5, 2)]).empty).toBe("all_in_stock");
    expect(restockBlock([item("a", 1, 2)]).empty).toBeNull();
  });
});

describe("serviceBlock", () => {
  it("красные и жёлтые пары; зелёные мимо; красные первыми, просроченные сверху", () => {
    const vehicles = [
      vehicle("red-over", { currentOdometer: 110_800 }), // −800 км
      vehicle("red-soon", { currentOdometer: 109_700 }), // 300 км
      vehicle("yellow", { currentOdometer: 108_600 }), // 1400 км
      vehicle("green", { currentOdometer: 100_000 }),
    ];
    const b = serviceBlock({
      items: [planItem("oil")],
      vehicles,
      points: vehicles.map((v) => point(v.vehicleId, "oil")),
      repairs: [],
      today: TODAY,
    });
    expect(b.rows.map((r) => [r.vehicleId, r.severity, r.kmLeft])).toEqual([
      ["red-over", "red", -800],
      ["red-soon", "red", 300],
      ["yellow", "yellow", 1400],
    ]);
    expect(b.anyComputed).toBe(true);
    expect(b.uncomputableVehicles).toBe(0);
    expect(b.hasPlan).toBe(true);
  });

  it("отдаёт оба остатка, если заданы оба; срок по дням двигает порядок", () => {
    const b = serviceBlock({
      items: [planItem("oil", { interval_months: 10 })],
      vehicles: [vehicle("a", { currentOdometer: 108_600 }), vehicle("b", { currentOdometer: 108_600 })],
      points: [
        point("a", "oil", { last_done_on: "2025-12-24" }), // срок 24.10 — через 12 дн.
        point("b", "oil", { last_done_on: "2025-12-07" }), // срок 07.10 — просрочено на 5 дн.
      ],
      repairs: [],
      today: TODAY,
    });
    expect(b.rows.map((r) => [r.vehicleId, r.kmLeft, r.daysLeft, r.severity])).toEqual([
      ["b", 1400, -5, "red"],
      ["a", 1400, 12, "yellow"],
    ]);
  });

  it("машина с открытым ремонтом остаётся с пометкой; архивные машины и пункты не участвуют", () => {
    const b = serviceBlock({
      items: [planItem("oil"), planItem("old", { archived_at: "2026-01-01" })],
      vehicles: [
        vehicle("a", { currentOdometer: 110_800 }),
        vehicle("arch", { currentOdometer: 110_800, is_archived: true }),
      ],
      points: [point("a", "oil"), point("a", "old"), point("arch", "oil")],
      repairs: [repair("r", { vehicle_id: "a", status: "in_progress" })],
      today: TODAY,
    });
    expect(b.rows).toHaveLength(1);
    expect(b.rows[0]).toMatchObject({ vehicleId: "a", inRepair: true, title: "Punkt oil" });
  });

  it("срок не посчитать: нет точки, точка больше пробега, нет года при диапазоне лет — одним числом машин", () => {
    const b = serviceBlock({
      items: [planItem("oil"), planItem("belt"), planItem("ranged", { year_from: 2019 })],
      vehicles: [
        vehicle("no-point"),
        vehicle("ahead"),
        vehicle("no-year", { year: null }),
        vehicle("skipped"),
      ],
      points: [
        point("ahead", "oil", { last_done_odometer: 200_000 }),
        point("ahead", "belt", { last_done_odometer: 200_000 }),
        point("ahead", "ranged", { last_done_odometer: 95_000 }),
        point("no-year", "oil", { last_done_odometer: 95_000 }),
        point("no-year", "belt", { last_done_odometer: 95_000 }),
        point("skipped", "oil", { skipped_at: "2026-01-01" }),
        point("skipped", "belt", { skipped_at: "2026-01-01" }),
        point("skipped", "ranged", { skipped_at: "2026-01-01" }),
      ],
      repairs: [],
      today: TODAY,
    });
    // no-point (3 пункта без точки), ahead (2 точки выше пробега), no-year (пункт с диапазоном лет).
    expect(b.uncomputableVehicles).toBe(3);
    // у ahead посчитан «ranged», у no-year — oil и belt.
    expect(b.anyComputed).toBe(true);
    expect(b.rows).toEqual([]);
  });

  it("срок не посчитан ни у одной пары — «ТО нет» писать нельзя", () => {
    const b = serviceBlock({ items: [planItem("oil")], vehicles: [vehicle("a")], points: [], repairs: [], today: TODAY });
    expect(b).toMatchObject({ rows: [], anyComputed: false, uncomputableVehicles: 1, hasPlan: true });
  });

  it("регламента нет вовсе (или весь в архиве)", () => {
    expect(serviceBlock({ items: [], vehicles: [vehicle("a")], points: [], repairs: [], today: TODAY }).hasPlan).toBe(false);
    expect(
      serviceBlock({ items: [planItem("x", { archived_at: "2026-01-01" })], vehicles: [vehicle("a")], points: [], repairs: [], today: TODAY }).hasPlan,
    ).toBe(false);
  });
});

describe("equipmentBlock", () => {
  const uvv = (kind: UvvState["kind"], over: Partial<UvvState> = {}): UvvState => ({
    kind,
    lastPassedOn: null,
    defectOn: null,
    nextCheckOn: null,
    ...over,
  });
  const eq = (id: string, state: UvvState, status: "active" | "retired" = "active") => ({ id, name: `Gerät ${id}`, status, uvv: state });

  it("просрочена → дефект → первая проверка → скоро; «в порядке», «без UVV» и списанное мимо", () => {
    const b = equipmentBlock(
      [
        eq("soon", uvv("due_soon", { nextCheckOn: "2026-10-30" })),
        eq("ok", uvv("ok", { nextCheckOn: "2027-05-01" })),
        eq("first", uvv("first_due")),
        eq("none", uvv("none")),
        eq("defect", uvv("defect_open", { defectOn: "2026-10-03", nextCheckOn: "2027-01-01" })),
        eq("overdue", uvv("overdue", { nextCheckOn: "2026-09-19" })),
        eq("retired", uvv("overdue", { nextCheckOn: "2026-01-01" }), "retired"),
      ],
      TODAY,
    );
    expect(b.rows.map((r) => [r.id, r.kind, r.days])).toEqual([
      ["overdue", "overdue", -23],
      ["defect", "defect_open", 81],
      ["first", "first_due", null],
      ["soon", "due_soon", 18],
    ]);
    expect(b.rows[1].defectOn).toBe("2026-10-03");
    expect(b.hasEquipment).toBe(true);
  });

  it("оборудования нет — и списанное за «есть» не считается", () => {
    expect(equipmentBlock([], TODAY).hasEquipment).toBe(false);
    expect(equipmentBlock([eq("r", uvv("none"), "retired")], TODAY).hasEquipment).toBe(false);
  });
});

describe("capRows", () => {
  it("лимит строк и «ещё N»; без лимита — все", () => {
    const rows = Array.from({ length: 11 }, (_, i) => i);
    expect(capRows(rows, 8)).toEqual({ shown: rows.slice(0, 8), more: 3 });
    expect(capRows(rows, null)).toEqual({ shown: rows, more: 0 });
    expect(capRows(rows.slice(0, 8), 8).more).toBe(0);
  });
});
