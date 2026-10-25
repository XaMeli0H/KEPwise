// Ремонты в ассистенте: инструменты предлагают запись, исполняет её карточка.
// Здесь — схемы инструментов и сборка предложений (Task 11, мастерская фирмы).
import { beforeEach, describe, expect, it, vi } from "vitest";

const VEHICLE = {
  id: "veh-1",
  plate_number: "B-KE 1212",
  make: "Ford",
  model: "Transit",
  status: "active",
  current_odometer: 84210,
  assigned_employee_id: null,
};

type Row = Record<string, unknown>;
let repairsRows: Row[] = [];
let tables: Record<string, Row[]> = {};
let rpcResult: { data: unknown; error: { message: string; code?: string } | null } = { data: [], error: null };

const inserted: { table: string; row: Row }[] = [];

function chain(rows: () => Row[], table = "") {
  const c: Record<string, unknown> = {};
  c.insert = (row: Row) => {
    inserted.push({ table, row });
    return c;
  };
  for (const m of ["select", "eq", "in", "order", "neq", "is", "not", "gte", "range"]) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null });
  return c;
}

// Топливо в vehicle_costs_summary считается по заправкам головной организации (v0.68.0):
// здесь оно не предмет проверки — заправок нет, читается пустой журнал.
vi.mock("@/lib/fuel-audit/fuel-org-server", () => ({
  fuelHeadOf: async () => "head",
  fuelCompanyOrgIds: async () => ["head"],
}));
vi.mock("@/lib/fuel-audit/month-server", () => ({ loadMonthViews: vi.fn(), auditStartMonth: vi.fn() }));

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) =>
      chain(() => tables[table] ?? (table === "vehicles" ? [VEHICLE] : repairsRows), table),
    rpc: async () => rpcResult,
  }),
}));

import { readFileSync } from "node:fs";
import { systemPrompt } from "./prompt";
import { buildProposal, executeReadTool, parseHumanNumber, sqlErrorForModel } from "./execute";
import { filterTools } from "./tools";
import type { ModuleAccess } from "@/types/database";
import { TOOLS } from "./tools";

const ORG = "org-1";
const build = (name: string, input: Record<string, unknown>) => buildProposal(name, input, ORG, "ru");
const props = (name: string) =>
  (TOOLS.find((t) => t.name === name)!.input_schema as { properties: Record<string, unknown>; required?: string[] });

beforeEach(() => {
  repairsRows = [];
  tables = {};
  inserted.length = 0;
  rpcResult = { data: [], error: null };
});

describe("схемы инструментов ремонта", () => {
  it("propose_add_repair: пробег и описание обязательны, старых параметров нет", () => {
    const { properties, required } = props("propose_add_repair");
    expect(Object.keys(properties).sort()).toEqual(["cause", "description", "odometer", "vehicle"]);
    expect(required).toEqual(["vehicle", "odometer", "description"]);
    expect((properties.cause as { enum: string[] }).enum).toEqual(["breakdown", "maintenance", "wear", "accident"]);
    for (const gone of ["severity", "isExternal", "serviceName", "occurredOn", "laborCost"]) {
      expect(properties).not.toHaveProperty(gone);
    }
  });

  it("описание add_repair объясняет «Сломана» и отсылает к записи выполненной работы", () => {
    const d = TOOLS.find((t) => t.name === "propose_add_repair")!.description;
    expect(d).toContain("«Сломана»");
    expect(d).toContain("propose_record_done_work");
  });

  it("propose_record_done_work (галочка «Работа уже сделана», 17.10): дата, пробег, суть, причина; стоимости, запчастей и пунктов нет", () => {
    const { properties, required } = props("propose_record_done_work");
    expect(required).toEqual(["vehicle", "occurredOn", "odometer", "description", "cause"]);
    expect((properties.cause as { enum: string[] }).enum).toEqual(["breakdown", "maintenance", "wear", "accident"]);
    expect(properties).toHaveProperty("resetCounter");
    for (const gone of ["parts", "resetItemIds", "severity", "laborCost"]) expect(properties).not.toHaveProperty(gone);
    const d = TOOLS.find((t) => t.name === "propose_record_done_work")!.description;
    expect(d).toContain("карточк");
    expect(d).toContain("НЕ меняется");
    expect(d).toContain("Работа уже сделана");
  });

  it("propose_report_breakdown: targetStatus и «scheduled» убраны", () => {
    const { properties, required } = props("propose_report_breakdown");
    expect(properties).not.toHaveProperty("targetStatus");
    expect((properties.reason as { enum: string[] }).enum).toEqual(["breakdown", "accident"]);
    expect(required).toEqual(["vehicle"]);
  });

  it("старые поля ремонта не встречаются в описаниях инструментов", () => {
    const all = TOOLS.map((t) => t.description + JSON.stringify(t.input_schema)).join("\n");
    expect(all).not.toMatch(/severity|is_service|in_maintenance|плановое ТО/);
  });

  it("запись ремонта открыта под правом мастерской, поломка — под автопарком", () => {
    expect(TOOLS.find((t) => t.name === "propose_add_repair")!.module).toBe("maintenance");
    expect(TOOLS.find((t) => t.name === "propose_record_done_work")!.module).toBe("maintenance");
    expect(TOOLS.find((t) => t.name === "propose_report_breakdown")!.module).toBe("fleet");
  });
});

describe("propose_add_repair", () => {
  it("предложение несёт createRepair-вход и честно говорит «Сломана»", async () => {
    const r = await build("propose_add_repair", {
      vehicle: "B-KE 1212",
      odometer: 84300,
      description: "Стучит подвеска",
      cause: "accident",
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.action).toBe("add_repair");
    expect(r.proposal.payload).toEqual({
      vehicleId: "veh-1",
      odometer: 84300,
      description: "Стучит подвеска",
      cause: "accident",
    });
    expect(r.proposal.fields.map((f) => f.value).join(" | ")).toContain("Сломана");
  });

  it("причина не названа или чужая — breakdown («Ремонт»)", async () => {
    const r = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: 84210, description: "x", cause: "scheduled" });
    expect(r.ok && r.proposal.payload.cause).toBe("breakdown");
  });

  it.each(["maintenance", "wear"])("новая причина %s (263) доходит до payload и подписана на карточке", async (cause) => {
    const r = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: 84210, description: "x", cause });
    expect(r.ok && r.proposal.payload.cause).toBe(cause);
    const label = cause === "maintenance" ? "Обслуживание" : "Износ";
    expect(r.ok && r.proposal.fields.map((f) => f.value)).toContain(label);
  });

  it("пробег ниже текущего пробега машины — переспрашиваем с числами, а не показываем карточку, которая не запишется", async () => {
    // База ответила бы repair_odometer_below_current (248, repair_create) уже после нажатия.
    const r = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: 84209, description: "Стук" });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^invalid_payload: odometer/) });
    expect((r as { error: string }).error).toContain("84209");
    expect((r as { error: string }).error).toContain("84210");
    // Равный текущему — можно (правило базы: «не ниже»).
    expect((await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: 84210, description: "Стук" })).ok).toBe(true);
  });

  it("у машины уже есть открытый ремонт — карточка предупреждает теми же словами, что форма; завести можно", async () => {
    // Открытые ремонты — из функции базы `vehicle_open_repairs`, а не из таблицы `repairs`:
    // диспетчер с одним «Автопарком» таблицу не читает (repairsRows пуст), а предупреждение обязано быть.
    rpcResult = { data: [{ id: "r1", description: "Сцепление", status: "in_progress" }], error: null };
    const r = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: 84300, description: "Стук" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.fields.map((f) => f.value)).toContain("У машины уже есть открытый ремонт. Завести ещё один всё равно можно.");
    // Без открытых ремонтов предупреждения нет.
    rpcResult = { data: [], error: null };
    const clean = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: 84300, description: "Стук" });
    expect(clean.ok && clean.proposal.fields.some((f) => f.value.includes("уже есть открытый ремонт"))).toBe(false);
  });

  it.each([
    [{ description: "x" }],
    [{ odometer: 10 }],
    [{ odometer: -5, description: "x" }],
    [{ odometer: "много", description: "x" }],
    [{ odometer: 10, description: "   " }],
  ])("кривой ввод %j — отказ invalid_payload", async (bad) => {
    const r = await build("propose_add_repair", { vehicle: "B-KE 1212", ...bad });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^invalid_payload/) });
  });

  it("неизвестная машина — vehicle_not_found", async () => {
    const r = await build("propose_add_repair", { vehicle: "NOPE", odometer: 1, description: "x" });
    expect(r).toEqual({ ok: false, error: "vehicle_not_found" });
  });
});

describe("propose_record_done_work", () => {
  const ok = { vehicle: "B-KE 1212", occurredOn: "2026-09-30", odometer: 80000, description: "Замена лампочки", cause: "maintenance" };

  it("минимальная запись: без запчастей, статус не меняется, пробег из прошлого допустим", async () => {
    const r = await build("propose_record_done_work", ok);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.action).toBe("record_done_work");
    expect(r.proposal.payload).toEqual({
      vehicleId: "veh-1",
      occurredOn: "2026-09-30",
      odometer: 80000,
      description: "Замена лампочки",
      cause: "maintenance",
      parts: [],
    });
    const text = r.proposal.fields.map((f) => f.value).join(" | ");
    expect(text).toContain("Обслуживание");
    expect(text).toContain("Статус машины не изменится");
    expect(text).not.toContain("Сломана");
  });

  it("сервис, счёт, гарантия и сброс «Общего ТО» доезжают до payload", async () => {
    const r = await build("propose_record_done_work", {
      ...ok,
      serviceName: "ATU",
      invoiceNumber: "R-77",
      underWarranty: true,
      workWarrantyUntil: "2027-09-30",
      resetCounter: true,
    });
    expect(r.ok && r.proposal.payload).toMatchObject({
      isExternal: true,
      serviceName: "ATU",
      invoiceNumber: "R-77",
      underWarranty: true,
      workWarrantyUntil: "2027-09-30",
      resetCounter: true,
      parts: [],
    });
  });

  it.each([
    [{ occurredOn: "30.09.2026" }],
    [{ occurredOn: undefined }],
    [{ odometer: undefined }],
    [{ description: "" }],
    [{ workWarrantyUntil: "скоро" }],
  ])("кривой ввод %j — отказ invalid_payload", async (bad) => {
    const r = await build("propose_record_done_work", { ...ok, ...bad });
    expect(r).toMatchObject({ ok: false, error: expect.stringMatching(/^invalid_payload/) });
  });

  it.each([undefined, "", "scheduled", "Wartung"])("причина %j (264) — переспросить, без подстановки", async (cause) => {
    const r = await build("propose_record_done_work", { ...ok, cause });
    expect(!r.ok && r.error).toMatch(/^invalid_payload: cause/);
  });

  it.each(["breakdown", "wear", "accident"])("причина %s доходит до payload", async (cause) => {
    const r = await build("propose_record_done_work", { ...ok, cause });
    expect(r.ok && r.proposal.payload.cause).toBe(cause);
  });
});

describe("propose_report_breakdown — псевдоним создания ремонта", () => {
  it("один createRepair-вход: пробег машины, причина из reason, без targetStatus", async () => {
    const r = await build("propose_report_breakdown", { vehicle: "B-KE 1212", reason: "accident", comment: "Помят бампер", targetStatus: "in_maintenance" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.action).toBe("report_breakdown");
    expect(r.proposal.payload).toEqual({
      vehicleId: "veh-1",
      odometer: 84210,
      description: "Помят бампер",
      cause: "accident",
    });
    expect(r.proposal.payload).not.toHaveProperty("targetStatus");
    expect(r.proposal.fields.map((f) => f.value).join(" | ")).toContain("Сломана");
  });

  it("без комментария описание — слово причины на языке человека; scheduled → breakdown", async () => {
    const r = await build("propose_report_breakdown", { vehicle: "B-KE 1212", reason: "scheduled" });
    expect(r.ok && r.proposal.payload).toMatchObject({ cause: "breakdown", description: "Поломка" });
  });
});

describe("propose_start_repair / propose_complete_repair", () => {
  it("старт: берёт единственный новый ремонт → setRepairStage in_progress", async () => {
    repairsRows = [{ id: "r1", description: "Тормоза", status: "new", occurred_on: "2026-10-01" }];
    const r = await build("propose_start_repair", { vehicle: "B-KE 1212" });
    expect(r.ok && r.proposal.action).toBe("start_repair");
    expect(r.ok && r.proposal.payload).toEqual({ id: "r1", stage: "in_progress" });
    expect(r.ok && r.proposal.fields.map((f) => f.value).join(" | ")).toContain("На ремонте");
  });

  it("старт: нового ремонта нет (есть только в работе) — no_new_repair", async () => {
    repairsRows = [{ id: "r1", description: "Тормоза", status: "in_progress", occurred_on: "2026-10-01" }];
    expect(await build("propose_start_repair", { vehicle: "B-KE 1212" })).toEqual({ ok: false, error: "no_new_repair" });
  });

  it("завершение: только из «В работе»; поля завершения собраны", async () => {
    repairsRows = [
      { id: "r1", description: "Тормоза", status: "new", occurred_on: "2026-10-01" },
      { id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" },
    ];
    const r = await build("propose_complete_repair", {
      vehicle: "B-KE 1212",
      occurredOn: "2026-10-10",
      finishedOdometer: 84500,
      serviceName: "ATU",
      invoiceNumber: "R-1",
      underWarranty: false,
      resetCounter: true,
    });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.proposal.action).toBe("complete_repair");
    expect(r.proposal.payload).toEqual({
      id: "r2",
      stage: "done",
      completion: {
        occurredOn: "2026-10-10",
        finishedOdometer: 84500,
        isExternal: true,
        serviceName: "ATU",
        invoiceNumber: "R-1",
        resetCounter: true,
      },
    });
  });

  it("завершение без параметров — пустой completion, ремонт найден", async () => {
    repairsRows = [{ id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" }];
    const r = await build("propose_complete_repair", { vehicle: "B-KE 1212" });
    expect(r.ok && r.proposal.payload).toEqual({ id: "r2", stage: "done", completion: {} });
  });

  it("завершение: нет ремонта в работе — no_in_progress_repair", async () => {
    repairsRows = [{ id: "r1", description: "Тормоза", status: "new", occurred_on: "2026-10-01" }];
    expect(await build("propose_complete_repair", { vehicle: "B-KE 1212" })).toEqual({
      ok: false,
      error: "no_in_progress_repair",
    });
  });

  it("два ремонта в работе — неоднозначность со списком; description сужает выбор", async () => {
    repairsRows = [
      { id: "r1", description: "Тормоза", status: "in_progress", occurred_on: "2026-10-01" },
      { id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" },
    ];
    const amb = await build("propose_complete_repair", { vehicle: "B-KE 1212" });
    expect(!amb.ok && amb.error).toMatch(/^repair_ambiguous: .*Тормоза.*Сцепление/);
    const one = await build("propose_complete_repair", { vehicle: "B-KE 1212", description: "сцепл" });
    expect(one.ok && (one.proposal.payload as { id: string }).id).toBe("r2");
  });

  it.each([
    [{ finishedOdometer: -1 }],
    [{ occurredOn: "вчера" }],
    [{ workWarrantyUntil: "потом" }],
  ])("кривой ввод завершения %j — invalid_payload", async (bad) => {
    repairsRows = [{ id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" }];
    expect(await build("propose_complete_repair", { vehicle: "B-KE 1212", ...bad })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/^invalid_payload/),
    });
  });
});

describe("M5: число, которое есть, но не разобрано, не теряется молча", () => {
  const done = { id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" };

  it.each([
    ["12500", 12500],
    ["12 500", 12500],
    ["1 200,50", 1200.5],
    ["1200.50", 1200.5],
    ["1.200,50", 1200.5],
    ["1,200.50", 1200.5],
    ["300 €", 300],
    [300, 300],
  ])("parseHumanNumber(%j) = %j", (raw, want) => {
    expect(parseHumanNumber(raw)).toEqual({ kind: "ok", value: want });
  });

  it.each(["1.200", "12,500", "-5", "много", "1,2,3", "12 5"])("неоднозначное %j — bad", (raw) => {
    expect(parseHumanNumber(raw)).toEqual({ kind: "bad" });
  });

  it("нет ключа и пустая строка — absent", () => {
    expect(parseHumanNumber(undefined)).toEqual({ kind: "absent" });
    expect(parseHumanNumber("  ")).toEqual({ kind: "absent" });
  });

  it("завершение: «84 500» принято; стоимость работы (16.10) в payload не попадает, даже если модель её прислала", async () => {
    repairsRows = [done];
    const r = await build("propose_complete_repair", { vehicle: "B-KE 1212", laborCost: "1 200,50", finishedOdometer: "84 500" });
    expect(r.ok && r.proposal.payload).toMatchObject({ completion: { finishedOdometer: 84500 } });
    expect(r.ok && (r.proposal.payload as { completion: Record<string, unknown> }).completion).not.toHaveProperty("laborCost");
  });

  it.each([
    [{ finishedOdometer: 84500.5 }, "finishedOdometer"],
    [{ finishedOdometer: "12,500" }, "finishedOdometer"],
    [{ occurredOn: "10.10.2026" }, "occurredOn"],
  ])("завершение: %j — invalid_payload с именем поля, ремонт не нужен", async (bad, field) => {
    repairsRows = [];
    const r = await build("propose_complete_repair", { vehicle: "B-KE 1212", ...bad });
    expect(!r.ok && r.error).toMatch(new RegExp("^invalid_payload: " + field));
  });

  it("add_repair: дробный пробег и строка-мусор — invalid_payload; «84 210» принято", async () => {
    const bad = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: 84210.5, description: "x" });
    expect(!bad.ok && bad.error).toMatch(/^invalid_payload: odometer/);
    const junk = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: "около ста тысяч", description: "x" });
    expect(!junk.ok && junk.error).toMatch(/^invalid_payload: odometer/);
    const ok = await build("propose_add_repair", { vehicle: "B-KE 1212", odometer: "84 210", description: "x" });
    expect(ok.ok && ok.proposal.payload.odometer).toBe(84210);
  });

  it("record_done_work: стоимость работы (16.10) не принимается и в payload не попадает", async () => {
    const base = { vehicle: "B-KE 1212", occurredOn: "2026-09-30", odometer: 1, description: "d", cause: "wear" };
    const ok = await build("propose_record_done_work", { ...base, laborCost: "0,5" });
    expect(ok.ok).toBe(true);
    expect(ok.ok && ok.proposal.payload).not.toHaveProperty("laborCost");
  });
});

describe("I2: набор инструментов ремонта по ролям", () => {
  const names = (a: ModuleAccess) => filterTools(TOOLS, a, false).map((t) => t.name);
  const repairTools = [
    "propose_add_repair",
    "propose_record_done_work",
    "propose_report_breakdown",
    "propose_start_repair",
    "propose_complete_repair",
  ];
  const mine = (a: ModuleAccess) => names(a).filter((n) => repairTools.includes(n));

  it("только автопарк: сообщить о поломке — да, мастерские — нет", () => {
    expect(mine({ fleet: "edit" })).toEqual(["propose_report_breakdown"]);
  });
  it("только мастерская: все пять, включая сообщение о поломке", () => {
    expect(mine({ maintenance: "edit" }).sort()).toEqual([...repairTools].sort());
  });
  it("оба права: каждый инструмент ровно один раз", () => {
    expect(mine({ fleet: "edit", maintenance: "edit" }).sort()).toEqual([...repairTools].sort());
  });
  it("просмотр без изменения — ни одного", () => {
    expect(mine({ fleet: "view", maintenance: "view" })).toEqual([]);
  });
  it("prompt.ts называет только существующие инструменты", () => {
    const prompt = readFileSync("src/lib/assistant/prompt.ts", "utf8");
    for (const n of prompt.match(/propose_[a-z_]+/g) ?? []) expect(TOOLS.some((t) => t.name === n), n).toBe(true);
  });
});

describe("M6: vehicle_costs_summary", () => {
  // B4 (фикс-волна 11.10): определение изменено. Было «только завершённые» (repairsCount 1,
  // unknownPriceParts 1, repairsCost 120.21) — список ремонтов и досье машины считали все
  // неотменённые, и ассистент называл по той же машине другую сумму.
  it("расходы на ремонт = все НЕ отменённые (завершённые + открытые); цена неизвестна — не в сумме, а в unknownPriceParts; суммы до центов", async () => {
    tables = {
      repairs: [
        { id: "a", vehicle_id: "veh-1", labor_cost: 100, status: "done" },
        { id: "b", vehicle_id: "veh-1", labor_cost: 50, status: "in_progress" },
        { id: "n", vehicle_id: "veh-1", labor_cost: 0, status: "new" },
      ],
      repair_parts: [
        { repair_id: "a", quantity: 2, unit_price: 10.105, price_known: true },
        { repair_id: "a", quantity: 1, unit_price: 0, price_known: false },
        { repair_id: "b", quantity: 1, unit_price: 0, price_known: false },
        { repair_id: "b", quantity: 3, unit_price: 4.5, price_known: true },
        { repair_id: "zzz", quantity: 9, unit_price: 9, price_known: true },
      ],
      fuel_entries: [],
      fuel_transactions: [],
      vehicle_odometer_entries: [],
    };
    const r = await executeReadTool("vehicle_costs_summary", {}, ORG);
    expect(r.ok).toBe(true);
    const row = (r as { json: Record<string, unknown>[] }).json[0];
    // a: 100 + 2 × 10,105 → 20,21 (копейки по строке запчасти); b: 50 + 13,50; n: 0.
    expect(row).toMatchObject({ repairsCount: 3, openRepairs: 2, unknownPriceParts: 2 });
    expect(row.repairsCost).toBe(183.71);
    // Доля открытых ремонтов — отдельно: их суммы ещё не окончательные.
    expect(row.openRepairsCost).toBe(63.5);
  });
  it("та же сумма, что считает досье машины (repairSums) на тех же строках", async () => {
    const { repairSums } = await import("@/lib/reports/vehicle/repair-sums");
    const repairs = [
      { id: "a", vehicle_id: "veh-1", labor_cost: 100, status: "done" },
      { id: "b", vehicle_id: "veh-1", labor_cost: 50, status: "in_progress" },
      { id: "c", vehicle_id: "veh-1", labor_cost: 999, status: "cancelled" },
    ];
    const parts = [
      { repair_id: "a", quantity: 3, unit_price: 0.335, price_known: true },
      { repair_id: "b", quantity: 1, unit_price: 7.005, price_known: true },
      { repair_id: "b", quantity: 1, unit_price: 0, price_known: false },
      { repair_id: "c", quantity: 1, unit_price: 500, price_known: true },
    ];
    // Подставная база фильтров не применяет: отменённый ремонт убирает сам запрос (.neq) — здесь его нет,
    // а его запчасть остаётся в выборке и должна быть отброшена кодом.
    tables = {
      repairs: repairs.filter((r) => r.status !== "cancelled"),
      repair_parts: parts,
      fuel_entries: [],
      fuel_transactions: [],
      vehicle_odometer_entries: [],
    };
    const r = await executeReadTool("vehicle_costs_summary", {}, ORG);
    const row = (r as { json: Record<string, unknown>[] }).json[0];
    const sums = repairSums(repairs as never, parts as never);
    expect(row.repairsCost).toBe(Math.round((sums.labor + sums.parts) * 100) / 100);
    expect(row.unknownPriceParts).toBe(sums.unknownPrice);
    expect(row.repairsCount).toBe(sums.counted.length);
  });
  it("описание называет определение: все неотменённые, открытые отдельно, без позиций с неизвестной ценой", () => {
    const d = TOOLS.find((t) => t.name === "vehicle_costs_summary")!.description;
    expect(d).toContain("unknownPriceParts");
    expect(d).toContain("openRepairs");
    expect(d).toContain("openRepairsCost");
    expect(d).toContain("НЕ отменённые");
    expect(d).not.toContain("ЗАВЕРШЁННЫЕ");
  });
  it("описание называет настоящий охват: машины активной локации, за всё время — и не обещает равенства со списком и досье", () => {
    const d = TOOLS.find((t) => t.name === "vehicle_costs_summary")!.description;
    expect(d).toContain("активной локации");
    expect(d).toContain("за всё время");
    expect(d).not.toContain("так же считают список ремонтов");
  });
  it("слова о статусе машины — как на экране: «На ремонте» и «к прежнему статусу», не «В ремонте» и не «на базу»", () => {
    const start = TOOLS.find((t) => t.name === "propose_start_repair")!.description;
    expect(start).toContain("«На ремонте»");
    expect(start).not.toContain("«В ремонте»");
    const done = TOOLS.find((t) => t.name === "propose_complete_repair")!.description;
    expect(done).toContain("к прежнему статусу");
    expect(done).not.toContain("возвращается на базу");
  });
  it("раздел в ответах называется как в навигации — «Мастерская», а не «Ремонт»", () => {
    const p = systemPrompt({ mode: "full", locale: "ru", orgName: "F", userName: "U", today: "2026-10-11", dataCatalog: "", toolNames: [] });
    const at = p.indexOf("Разделы называй");
    expect(at).toBeGreaterThan(-1);
    const style = p.slice(at, at + 400);
    expect(style).toContain("«Мастерская»");
    expect(style).not.toContain("«Ремонт»");
  });
  it("подсказка витрины ai.repairs даёт то же определение расходов на ремонт", async () => {
    const { DATASETS } = await import("./datasets");
    const cols = DATASETS.find((x) => x.name === "ai.repairs")!.columns;
    expect(cols).toContain("кроме cancelled");
    expect(cols).toContain("parts_without_price");
  });
  it("в описаниях витрин нет ни двойных кавычек, ни знака $ — модель повторила бы их в запросе", async () => {
    const { DATASETS } = await import("./datasets");
    for (const d of DATASETS) {
      expect(`${d.purpose} ${d.columns}`, d.name).not.toMatch(/["$]/);
    }
  });
});

describe("Security: ошибки запроса не несут значений строк", () => {
  it("22P02 с цитатой значения — значения нет в тексте, SQLSTATE есть", () => {
    const msg = sqlErrorForModel({ message: 'invalid input syntax for type integer: "Müller GmbH, Hauptstr. 5"', code: "22P02" });
    expect(msg).not.toContain("Müller");
    expect(msg).toContain("22P02");
  });
  it("без кода, но с цитатой в конце — тоже вычищено", () => {
    expect(sqlErrorForModel({ message: 'invalid input syntax for type date: "секрет"' })).not.toContain("секрет");
  });
  it("42703 с именем колонки — имя остаётся", () => {
    const m = 'column "severity" does not exist';
    // Round 5: имя остаётся, когда оно набрано в запросе (раньше — всегда).
    expect(sqlErrorForModel({ message: m, code: "42703" }, "select severity from ai.repairs")).toBe(m);
  });
  it("module_forbidden — без изменений", () => {
    expect(sqlErrorForModel({ message: "module_forbidden:maintenance", code: "P0001" })).toBe("module_forbidden:maintenance");
  });
  it("run_query: сырая ошибка базы с чужим значением до модели не доходит", async () => {
    rpcResult = { data: null, error: { message: 'invalid input syntax for type integer: "ЧУЖОЕ"', code: "22P02" } };
    const r = await executeReadTool("run_query", { sql: "select count(*) from ai.vehicles" }, ORG, {
      access: { fleet: "view" },
      adminBypass: true,
      userId: "u",
    });
    expect(JSON.stringify(r)).not.toContain("ЧУЖОЕ");
    expect(JSON.stringify(r)).toContain("22P02");
  });
});

describe("B7: итоговый пробег не ниже пробега ремонта — отказ на этапе предложения", () => {
  const inWork = (odometer: number | null) => [
    { id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02", odometer },
  ];
  it("ниже пробега ремонта — invalid_payload с обоими числами, карточки нет", async () => {
    repairsRows = inWork(84300);
    const r = await build("propose_complete_repair", { vehicle: "B-KE 1212", finishedOdometer: 84000 });
    expect(r.ok).toBe(false);
    expect(!r.ok && r.error).toMatch(/^invalid_payload: finishedOdometer/);
    expect(!r.ok && r.error).toContain("84300");
    expect(!r.ok && r.error).toContain("84000");
  });
  it("равный пробегу ремонта и больший — проходят", async () => {
    repairsRows = inWork(84300);
    const same = await build("propose_complete_repair", { vehicle: "B-KE 1212", finishedOdometer: 84300 });
    expect(same.ok).toBe(true);
    const more = await build("propose_complete_repair", { vehicle: "B-KE 1212", finishedOdometer: 84301 });
    expect(more.ok && (more.proposal.payload as { completion: unknown }).completion).toEqual({ finishedOdometer: 84301 });
  });
  it("итоговый пробег не назван или у ремонта пробега нет — проверки нет", async () => {
    repairsRows = inWork(84300);
    expect((await build("propose_complete_repair", { vehicle: "B-KE 1212" })).ok).toBe(true);
    repairsRows = inWork(null);
    expect((await build("propose_complete_repair", { vehicle: "B-KE 1212", finishedOdometer: 5 })).ok).toBe(true);
  });
  it("ремонт сначала находится: при неоднозначности отвечаем списком, а не пробегом чужого ремонта", async () => {
    repairsRows = [
      { id: "r1", description: "Тормоза", status: "in_progress", occurred_on: "2026-10-01", odometer: 90000 },
      { id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02", odometer: 100 },
    ];
    const r = await build("propose_complete_repair", { vehicle: "B-KE 1212", finishedOdometer: 500 });
    expect(!r.ok && r.error).toMatch(/^repair_ambiguous/);
  });
});

describe("A14: двойные кавычки и знак $ в запросе ассистента", () => {
  const ctx = { access: { fleet: "view" } as ModuleAccess, adminBypass: true, userId: "u" };
  it("run_query: отказ до базы, с текстом, по которому модель перепишет запрос", async () => {
    // Дойди запрос до базы — подставной rpc вернул бы строки, и ответом был бы не отказ.
    rpcResult = { data: [{ n: 1 }], error: null };
    const r = await executeReadTool("run_query", { sql: 'select count(*) as "Anzahl" from ai.vehicles' }, ORG, ctx);
    expect(r).toMatchObject({ ok: true, json: { error: "forbidden_character" } });
    const message = (r as unknown as { json: { message: string } }).json.message;
    expect(message).toContain("двойные кавычки");
    expect(message).toContain("$");
    expect(message).toContain("snake_case");
  });
  it("отказ базы forbidden_keyword — не голое слово, а подсказка; код остаётся в тексте", () => {
    const m = sqlErrorForModel({ message: "forbidden_keyword", code: "42501" }, "select 1");
    expect(m).toMatch(/^forbidden_keyword/);
    expect(m).toContain("двойные кавычки");
    expect(m).toContain("$");
  });
  it("подсказка — постоянный текст: значение из сообщения базы в неё не попадает", () => {
    // Только точное слово шлюза; всё прочее с этим началом идёт общим текстом (закрыто по умолчанию).
    const m = sqlErrorForModel({ message: "forbidden_keyword: СЕКРЕТ", code: "42501" }, "select 1");
    expect(m).not.toContain("СЕКРЕТ");
    expect(m).not.toContain("forbidden_keyword");
  });
  it("остальные отказы шлюза идут дословно, как раньше", () => {
    for (const g of ["not_select", "multiple_statements", "too_long", "unknown_relation", "not_a_member"]) {
      expect(sqlErrorForModel({ message: g, code: "42501" })).toBe(g);
    }
  });
  it("промпт называет правило модели", () => {
    const p = systemPrompt({ mode: "full", locale: "ru", orgName: "F", userName: "U", today: "2026-10-11", dataCatalog: "", toolNames: [] });
    expect(p).toContain("двойные кавычки");
    expect(p).toContain("snake_case");
  });
});

describe("A15: длинное сообщение класса 42 не разбирается семействами (ReDoS)", () => {
  it("враждебная строка на тысячи знаков — общий текст и быстро", () => {
    // Кубический перебор у `(.+) types (.+) and (.+) cannot be matched`: много « types » и « and »,
    // а хвоста «cannot be matched» нет. Замер без порога: 4 200 знаков — 0,2 с, 8 400 — 1,8 с,
    // 56 000 — минуты (процесс не отвечает). Размер здесь такой, чтобы тест падал, а не висел.
    const evil = "x" + " types y and z".repeat(600);
    const started = performance.now();
    const m = sqlErrorForModel({ message: evil, code: "42804" }, "select x, y, z from ai.vehicles");
    const ms = performance.now() - started;
    expect(m).toBe("Запрос не выполнен (SQLSTATE 42804). Упрости запрос или проверь типы.");
    expect(ms).toBeLessThan(200);
  });
  it("порог — 300 знаков: короткое сообщение семейства по-прежнему идёт дословно", () => {
    const ok = "UNION types integer and text cannot be matched";
    expect(sqlErrorForModel({ message: ok, code: "42804" }, "select 1 union select 'a'")).toBe(ok);
    const long = `function ${"f".repeat(300)}(integer) does not exist`;
    expect(sqlErrorForModel({ message: long, code: "42883" }, `select ${"f".repeat(300)}(1)`)).toMatch(/^Запрос не выполнен/);
  });
  it("сообщение с кавычками порогом не затронуто: длинное имя из запроса остаётся подсказкой", () => {
    const name = "c".repeat(320);
    const m = `column "${name}" does not exist`;
    expect(sqlErrorForModel({ message: m, code: "42703" }, `select ${name} from ai.vehicles`)).toBe(m);
  });
});

describe("Round 2 C: флаги и даты на этапе предложения", () => {
  const base = { vehicle: "B-KE 1212", occurredOn: "2026-09-30", odometer: 1, description: "d", cause: "maintenance" };
  const TODAY = "2026-10-11";
  const buildT = (name: string, input: Record<string, unknown>) => buildProposal(name, input, ORG, "ru", TODAY);

  it.each([
    ["true", true],
    ["да", true],
    [1, true],
    ["нет", false],
    [false, false],
  ])("underWarranty %j принят как %j", async (raw, want) => {
    const r = await buildT("propose_record_done_work", { ...base, underWarranty: raw });
    expect(r.ok && (r.proposal.payload.underWarranty ?? false)).toBe(want);
  });

  it("resetCounter «да» не теряется, мусор — invalid_payload", async () => {
    const ok = await buildT("propose_record_done_work", { ...base, resetCounter: "да" });
    expect(ok.ok && ok.proposal.payload.resetCounter).toBe(true);
    const bad = await buildT("propose_record_done_work", { ...base, resetCounter: "может быть" });
    expect(!bad.ok && bad.error).toMatch(/^invalid_payload: resetCounter/);
  });

  it("завершение: флаг-мусор отказывает ДО поиска ремонта", async () => {
    repairsRows = [];
    const r = await buildT("propose_complete_repair", { vehicle: "B-KE 1212", underWarranty: "возможно" });
    expect(!r.ok && r.error).toMatch(/^invalid_payload: underWarranty/);
  });

  it("несуществующий день и дата из будущего отвергаются сразу", async () => {
    const feb = await buildT("propose_record_done_work", { ...base, occurredOn: "2026-02-31" });
    expect(!feb.ok && feb.error).toMatch(/^invalid_payload: occurredOn.*календар/);
    const fut = await buildT("propose_record_done_work", { ...base, occurredOn: "2026-10-12" });
    expect(!fut.ok && fut.error).toMatch(/^invalid_payload: occurredOn.*будущем/);
    const today = await buildT("propose_record_done_work", { ...base, occurredOn: TODAY });
    expect(today.ok).toBe(true);
  });

  it("завершение: дата работы из будущего отвергается; гарантия «до» в будущем — нормально", async () => {
    repairsRows = [{ id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" }];
    const fut = await buildT("propose_complete_repair", { vehicle: "B-KE 1212", occurredOn: "2027-01-01" });
    expect(!fut.ok && fut.error).toMatch(/^invalid_payload: occurredOn/);
    const ok = await buildT("propose_complete_repair", { vehicle: "B-KE 1212", workWarrantyUntil: "2027-01-01" });
    expect(ok.ok).toBe(true);
  });
});

describe("Round 2 B: инструкции про ремонт строятся по набору инструментов роли", () => {
  const base = { locale: "ru", orgName: "F", userName: "U", today: "2026-10-11", dataCatalog: "" };
  const namesFor = (a: ModuleAccess) => filterTools(TOOLS, a, false).map((t) => t.name);
  const workshopNames = ["propose_add_repair", "propose_start_repair", "propose_complete_repair"];

  it("только автопарк: есть propose_report_breakdown, трёх мастерских имён нет", () => {
    const p = systemPrompt({ ...base, mode: "full", toolNames: namesFor({ fleet: "edit" }) });
    expect(p).toContain("propose_report_breakdown");
    for (const n of workshopNames) expect(p).not.toContain(n);
  });

  it("мастерская: все названы", () => {
    const p = systemPrompt({ ...base, mode: "full", toolNames: namesFor({ maintenance: "edit" }) });
    for (const n of [...workshopNames, "propose_report_breakdown", "propose_record_done_work"]) expect(p).toContain(n);
  });

  it("без прав на ремонт: ни одного имени", () => {
    const p = systemPrompt({ ...base, mode: "full", toolNames: namesFor({ claims: "edit" }) });
    for (const n of [...workshopNames, "propose_report_breakdown", "propose_record_done_work"]) expect(p).not.toContain(n);
  });
});

describe("Round 2 E: журнал запросов и SQLSTATE-тексты", () => {
  it("в ai_query_log уходит отредактированный текст, значения строки там нет", async () => {
    const logged: string[] = [];
    rpcResult = { data: null, error: { message: 'invalid input syntax for type integer: "ЧУЖОЕ"', code: "22P02" } };
    const spy = vi.spyOn(console, "error").mockImplementation((...a) => void logged.push(a.join(" ")));
    await executeReadTool("run_query", { sql: "select count(*) from ai.vehicles" }, ORG, {
      access: { fleet: "view" },
      adminBypass: true,
      userId: "u",
    });
    spy.mockRestore();
    const row = inserted.find((i) => i.table === "ai_query_log")?.row;
    expect(String(row?.error)).toContain("22P02");
    expect(JSON.stringify(row)).not.toContain("ЧУЖОЕ");
    // сырого значения нет и в серверном логе
    expect(logged.join("\n")).not.toContain("ЧУЖОЕ");
  });

  it("22012 → деление на ноль, 22003/22008 → переполнение, остальные 22 → преобразование", () => {
    expect(sqlErrorForModel({ message: "division by zero", code: "22012" })).toMatch(/Деление на ноль.*22012/);
    expect(sqlErrorForModel({ message: 'out of range: "9999999999"', code: "22003" })).toMatch(/Переполнение.*22003/);
    expect(sqlErrorForModel({ message: 'date/time field value out of range: "2026-13-45"', code: "22008" })).not.toContain("2026-13-45");
    expect(sqlErrorForModel({ message: 'invalid x: "v"', code: "22P02" })).toMatch(/преобразования.*22P02/);
  });
});

describe("Round 3: sqlErrorForModel закрыт по умолчанию", () => {
  it("нет кода и незнакомое сообщение — общий текст, сырого нет", () => {
    const m = sqlErrorForModel({ message: "что-то про клиента Müller GmbH" });
    expect(m).not.toContain("Müller");
    expect(m).toMatch(/^Запрос не выполнен/);
  });
  it("нет кода + module_forbidden — без изменений", () => {
    expect(sqlErrorForModel({ message: "module_forbidden:maintenance" })).toBe("module_forbidden:maintenance");
  });
  it("23505 с DETAIL со значением — общий текст со SQLSTATE", () => {
    const m = sqlErrorForModel({
      message: 'duplicate key value violates unique constraint "x"\nDETAIL: Key (email)=(a@b.de) already exists.',
      code: "23505",
    });
    expect(m).not.toContain("a@b.de");
    expect(m).toContain("23505");
  });
  it("57014 — таймаут; 42P01 — идентификатор остаётся; P0001 с неизвестным сообщением — закрыто", () => {
    expect(sqlErrorForModel({ message: "canceling statement due to statement timeout", code: "57014" })).toMatch(
      /слишком долго.*57014/,
    );
    // Round 4: 42P01 дословно только когда имя набрано в самом запросе (раньше — всегда).
    expect(
      sqlErrorForModel({ message: 'relation "ai.nope" does not exist', code: "42P01" }, "select 1 from ai.nope"),
    ).toContain("ai.nope");
    expect(sqlErrorForModel({ message: "Müller", code: "P0001" })).not.toContain("Müller");
  });
  it("логгер run_query при ошибке данных не получает сырого значения", async () => {
    rpcResult = { data: null, error: { message: 'invalid input syntax for type integer: "ЧУЖОЕ"', code: "22P02" } };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    await executeReadTool("run_query", { sql: "select count(*) from ai.vehicles" }, ORG, {
      access: { fleet: "view" },
      adminBypass: true,
      userId: "u",
    });
    const logged = JSON.stringify(spy.mock.calls);
    spy.mockRestore();
    expect(logged).not.toContain("ЧУЖОЕ");
    expect(logged).toContain("22P02");
  });
});

describe("Round 4: сначала SQLSTATE, постоянные строки базы наружу не идут", () => {
  const GENERIC = /^Запрос не выполнен/;

  it("ai_data_error + 22012 → деление на ноль со SQLSTATE и подсказкой nullif, а не голое слово", () => {
    const m = sqlErrorForModel({ message: "ai_data_error", code: "22012" });
    expect(m).toMatch(/Деление на ноль.*22012/);
    expect(m).toContain("nullif");
    expect(m).not.toContain("ai_data_error");
  });
  it("ai_data_error + 22P02 → текст про преобразование; 22003 → переполнение", () => {
    expect(sqlErrorForModel({ message: "ai_data_error", code: "22P02" })).toMatch(/преобразования.*22P02/);
    expect(sqlErrorForModel({ message: "ai_query_failed", code: "22003" })).toMatch(/Переполнение.*22003/);
  });
  it("ai_query_failed + 42P01 (::regclass по значению строки) → общий текст, не дословно", () => {
    const m = sqlErrorForModel({ message: "ai_query_failed", code: "42P01" }, "select 1");
    expect(m).toMatch(GENERIC);
    expect(m).toContain("42P01");
    expect(m).not.toContain("ai_query_failed");
  });
  it("ai_query_failed + 42703 и 23505 → общий текст; + 57014 → таймаут", () => {
    expect(sqlErrorForModel({ message: "ai_query_failed", code: "42703" })).toMatch(GENERIC);
    expect(sqlErrorForModel({ message: "ai_data_error", code: "23505" })).toMatch(GENERIC);
    expect(sqlErrorForModel({ message: "ai_query_failed", code: "57014" })).toMatch(/слишком долго.*57014/);
  });
  it("ai_data_error и ai_query_failed БЕЗ кода → общий текст, никогда голое слово", () => {
    for (const w of ["ai_data_error", "ai_query_failed"]) {
      const m = sqlErrorForModel({ message: w });
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain(w);
    }
  });
  it("42P01: имени из сообщения нет в запросе → оно пришло из данных, общий текст без него", () => {
    const m = sqlErrorForModel(
      { message: 'relation "LEAKMARK 9" does not exist', code: "42P01" },
      "select name::regclass from ai.vehicles",
    );
    expect(m).toMatch(GENERIC);
    expect(m).not.toContain("LEAKMARK");
  });
  it("42P01: имя набрано в самом запросе → дословно", () => {
    const msg = 'relation "ai.nope" does not exist';
    expect(sqlErrorForModel({ message: msg, code: "42P01" }, "select count(*) from ai.nope")).toBe(msg);
    // регистр идентификатора без кавычек база приводит к нижнему
    expect(sqlErrorForModel({ message: msg, code: "42P01" }, "select count(*) from AI.Nope")).toBe(msg);
  });
  it("42P01 / 42704: запрос не передан, имя — часть другого слова, или имени в кавычках нет → общий текст", () => {
    expect(sqlErrorForModel({ message: 'relation "ai.nope" does not exist', code: "42P01" })).toMatch(GENERIC);
    expect(sqlErrorForModel({ message: 'type "mark" does not exist', code: "42704" }, "select 'x' as remarks")).toMatch(GENERIC);
    expect(sqlErrorForModel({ message: "relation does not exist", code: "42P01" }, "select 1")).toMatch(GENERIC);
    expect(sqlErrorForModel({ message: 'relation "" does not exist', code: "42P01" }, 'select ""')).toMatch(GENERIC);
  });
  it("42704: тип набран в запросе → дословно", () => {
    const msg = 'type "numberic" does not exist';
    expect(sqlErrorForModel({ message: msg, code: "42704" }, "select km::numberic from ai.vehicles")).toBe(msg);
  });
  it("42703 — дословно; класс 42 вне списка планирования (42501, 42P18) — общий текст", () => {
    const msg = 'column "nope" does not exist';
    // Round 5: запрос обязателен и для 42703.
    expect(sqlErrorForModel({ message: msg, code: "42703" }, "select nope from ai.vehicles")).toBe(msg);
    expect(sqlErrorForModel({ message: "permission denied for table secret", code: "42501" })).toMatch(GENERIC);
    expect(sqlErrorForModel({ message: 'could not determine type of "Müller"', code: "42P18" })).toMatch(GENERIC);
  });
  it("отказы шлюза — дословно, с кодом 42501 и без него; ai_org_not_set в списке", () => {
    expect(sqlErrorForModel({ message: "ai_org_not_set" })).toBe("ai_org_not_set");
    expect(sqlErrorForModel({ message: "not_select", code: "42501" })).toBe("not_select");
    expect(sqlErrorForModel({ message: "module_forbidden:fleet", code: "42501" })).toBe("module_forbidden:fleet");
  });
  it("57014 → текст про таймаут", () => {
    expect(sqlErrorForModel({ message: "canceling statement due to statement timeout", code: "57014" })).toMatch(
      /слишком долго.*57014/,
    );
  });

  describe("Round 5: ни одно сообщение класса 42 не идёт на доверии", () => {
    const Q = "select vendor_name::regproc, km frm ai.vehicles where km = note group by 1";

    it("42601 от ::regtype по значению строки → общий текст, значения нет", () => {
      const m = sqlErrorForModel({ message: 'invalid type name "LEAKMARK 9"', code: "42601" }, Q);
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain("LEAKMARK");
    });
    it("42883 от ::regproc по значению строки → общий текст, значения нет", () => {
      const m = sqlErrorForModel({ message: 'function "leakmark_fn" does not exist', code: "42883" }, Q);
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain("leakmark_fn");
    });
    it("значение с кавычкой внутри не протаскивает середину: проверяется всё от первой кавычки до последней", () => {
      const m = sqlErrorForModel({ message: 'invalid type name "km" LEAKMARK "note"', code: "42601" }, Q);
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain("LEAKMARK");
    });
    it("42601 с куском, набранным в запросе → дословно", () => {
      const msg = 'syntax error at or near "frm"';
      expect(sqlErrorForModel({ message: msg, code: "42601" }, Q)).toBe(msg);
    });
    it("42703: имя есть в запросе → дословно, нет → общий текст", () => {
      const msg = 'column "nope" does not exist';
      expect(sqlErrorForModel({ message: msg, code: "42703" }, "select nope from ai.vehicles")).toBe(msg);
      const m = sqlErrorForModel({ message: msg, code: "42703" }, "select km from ai.vehicles");
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain("nope");
    });
    it("без кавычек: семейство из списка, типы и оператор из запроса → дословно", () => {
      const op = "operator does not exist: integer = text";
      expect(sqlErrorForModel({ message: op, code: "42883" }, Q)).toBe(op);
      const fn = "function date_trunk(unknown, timestamp with time zone) does not exist";
      expect(sqlErrorForModel({ message: fn, code: "42883" }, "select date_trunk('month', created_at) from ai.repairs")).toBe(fn);
      const end = "syntax error at end of input";
      expect(sqlErrorForModel({ message: end, code: "42601" }, Q)).toBe(end);
      const arg = "argument of WHERE must be type boolean, not type integer";
      expect(sqlErrorForModel({ message: arg, code: "42804" }, Q)).toBe(arg);
    });
    it("без кавычек: семейство из списка, но слово не из запроса и не имя типа (::regoper по значению) → общий текст", () => {
      const m = sqlErrorForModel({ message: "operator does not exist: leakmark", code: "42883" }, Q);
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain("leakmark");
      const f = sqlErrorForModel({ message: "function leakmark_fn(integer) does not exist", code: "42883" }, Q);
      expect(f).toMatch(GENERIC);
      expect(f).not.toContain("leakmark_fn");
      // оператора «@@@» в запросе нет
      expect(sqlErrorForModel({ message: "operator does not exist: integer @@@ text", code: "42883" }, Q)).toMatch(GENERIC);
    });
    it("без кавычек и не из списка семейств → общий текст", () => {
      const m = sqlErrorForModel({ message: "text search configuration leakmark does not exist", code: "42704" }, Q);
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain("leakmark");
      expect(sqlErrorForModel({ message: "что-то новое про km", code: "42601" }, Q)).toMatch(GENERIC);
    });
    it("запрос не передан → общий текст для любого сообщения класса 42", () => {
      for (const [message, code] of [
        ['syntax error at or near "frm"', "42601"],
        ['column "nope" does not exist', "42703"],
        ["operator does not exist: integer = text", "42883"],
        ["syntax error at end of input", "42601"],
        ['relation "ai.nope" does not exist', "42P01"],
      ]) {
        expect(sqlErrorForModel({ message, code }), message).toMatch(GENERIC);
      }
    });
  });

  const run = async (sql: string, error: { message: string; code?: string }) => {
    rpcResult = { data: null, error };
    const spy = vi.spyOn(console, "error").mockImplementation(() => {});
    const r = await executeReadTool("run_query", { sql }, ORG, { access: { fleet: "view" }, adminBypass: true, userId: "u" });
    const logged = JSON.stringify(spy.mock.calls);
    spy.mockRestore();
    return { r: JSON.stringify(r), logged };
  };

  describe("Round 5: module_forbidden — только настоящий ключ права", () => {
    const SQL = "select count(*) from ai.vehicles";

    it("настоящий модуль — как раньше, с кодом 42501 и без него", async () => {
      expect(sqlErrorForModel({ message: "module_forbidden:maintenance" })).toBe("module_forbidden:maintenance");
      expect(sqlErrorForModel({ message: "module_forbidden:maintenance", code: "42501" })).toBe("module_forbidden:maintenance");
      const { r } = await run(SQL, { message: "module_forbidden:maintenance", code: "42501" });
      expect(JSON.parse(r)).toEqual({ ok: true, json: { error: "module_forbidden", module: "maintenance" } });
    });
    it("выдуманный «модуль» (значение строки, перекодированное в буквы) → общий текст, строки нет ни в ответе, ни в логах", async () => {
      const m = sqlErrorForModel({ message: "module_forbidden:ghijklmnopabc", code: "42501" });
      expect(m).toMatch(GENERIC);
      expect(m).not.toContain("ghijklmnopabc");
      inserted.length = 0;
      const { r, logged } = await run(SQL, { message: "module_forbidden:ghijklmnopabc", code: "42501" });
      expect(r).not.toContain("ghijklmnopabc");
      expect(r).toContain("sql_error");
      expect(logged).not.toContain("ghijklmnopabc");
      expect(JSON.stringify(inserted)).not.toContain("ghijklmnopabc");
    });
    it("другой регистр и хвост после ключа → общий текст", async () => {
      for (const message of ["module_forbidden:Maintenance", "module_forbidden:maintenance и ещё", "x module_forbidden:fleet"]) {
        expect(sqlErrorForModel({ message, code: "42501" }), message).toMatch(GENERIC);
        const { r } = await run(SQL, { message, code: "42501" });
        expect(r, message).toContain("sql_error");
      }
    });
  });

  it("серверный лог: литералы запроса обезличены", async () => {
    const { logged } = await run("select count(*) from ai.vehicles where plate = 'B-MU 4711' and note ilike '%Müller%'", {
      message: "ai_data_error",
      code: "22P02",
    });
    expect(logged).toContain("ai.vehicles");
    expect(logged).not.toContain("4711");
    expect(logged).not.toContain("Müller");
  });
  it("run_query сквозной: 42P01 с именем из данных до модели и лога не доходит, с именем из запроса — доходит", async () => {
    const leaked = await run("select count(*) from ai.vehicles where plate::regclass is null", {
      message: 'relation "LEAKMARK 9" does not exist',
      code: "42P01",
    });
    expect(leaked.r).not.toContain("LEAKMARK");
    expect(leaked.logged).not.toContain("LEAKMARK");
    // Незнакомую витрину отсекает ещё checkQuery, до базы доходит опечатка в типе (42704).
    const own = await run("select count(*)::numberic from ai.vehicles", {
      message: 'type "numberic" does not exist',
      code: "42704",
    });
    expect(own.r).toContain('type \\"numberic\\" does not exist');
  });
});
