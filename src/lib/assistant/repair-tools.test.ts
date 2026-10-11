// Ремонты в ассистенте: инструменты предлагают запись, исполняет её карточка.
// Здесь — схемы инструментов и сборка предложений (Task 11, мастерская фирмы).
import { beforeEach, describe, expect, it, vi } from "vitest";

const VEHICLE = {
  id: "veh-1",
  fleet_number: "KEP-12",
  plate_number: "B-KE 1212",
  make: "Ford",
  model: "Transit",
  status: "active",
  current_odometer: 84210,
  assigned_employee_id: null,
};

type Row = Record<string, unknown>;
let repairsRows: Row[] = [];

function chain(rows: () => Row[]) {
  const c: Record<string, unknown> = {};
  for (const m of ["select", "eq", "in", "order", "neq", "is", "range"]) c[m] = () => c;
  c.then = (resolve: (v: unknown) => unknown) => resolve({ data: rows(), error: null });
  return c;
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    from: (table: string) => chain(() => (table === "vehicles" ? [VEHICLE] : repairsRows)),
  }),
}));

import { buildProposal } from "./execute";
import { TOOLS } from "./tools";

const ORG = "org-1";
const build = (name: string, input: Record<string, unknown>) => buildProposal(name, input, ORG, "ru");
const props = (name: string) =>
  (TOOLS.find((t) => t.name === name)!.input_schema as { properties: Record<string, unknown>; required?: string[] });

beforeEach(() => {
  repairsRows = [];
});

describe("схемы инструментов ремонта", () => {
  it("propose_add_repair: пробег и описание обязательны, старых параметров нет", () => {
    const { properties, required } = props("propose_add_repair");
    expect(Object.keys(properties).sort()).toEqual(["cause", "description", "odometer", "vehicle"]);
    expect(required).toEqual(["vehicle", "odometer", "description"]);
    expect((properties.cause as { enum: string[] }).enum).toEqual(["breakdown", "accident"]);
    for (const gone of ["severity", "isExternal", "serviceName", "occurredOn", "laborCost"]) {
      expect(properties).not.toHaveProperty(gone);
    }
  });

  it("описание add_repair объясняет «Сломана» и отсылает к записи выполненной работы", () => {
    const d = TOOLS.find((t) => t.name === "propose_add_repair")!.description;
    expect(d).toContain("«Сломана»");
    expect(d).toContain("propose_record_done_work");
  });

  it("propose_record_done_work: дата, пробег, суть, стоимость; запчастей и пунктов регламента нет", () => {
    const { properties, required } = props("propose_record_done_work");
    expect(required).toEqual(["vehicle", "occurredOn", "odometer", "description", "laborCost"]);
    expect(properties).toHaveProperty("resetCounter");
    for (const gone of ["parts", "resetItemIds", "severity"]) expect(properties).not.toHaveProperty(gone);
    const d = TOOLS.find((t) => t.name === "propose_record_done_work")!.description;
    expect(d).toContain("карточк");
    expect(d).toContain("НЕ меняется");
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
      vehicle: "KEP-12",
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

  it("причина не названа или чужая — breakdown", async () => {
    const r = await build("propose_add_repair", { vehicle: "KEP-12", odometer: 1, description: "x", cause: "scheduled" });
    expect(r.ok && r.proposal.payload.cause).toBe("breakdown");
  });

  it.each([
    [{ description: "x" }],
    [{ odometer: 10 }],
    [{ odometer: -5, description: "x" }],
    [{ odometer: "много", description: "x" }],
    [{ odometer: 10, description: "   " }],
  ])("кривой ввод %j — отказ invalid_payload", async (bad) => {
    const r = await build("propose_add_repair", { vehicle: "KEP-12", ...bad });
    expect(r).toEqual({ ok: false, error: "invalid_payload" });
  });

  it("неизвестная машина — vehicle_not_found", async () => {
    const r = await build("propose_add_repair", { vehicle: "NOPE", odometer: 1, description: "x" });
    expect(r).toEqual({ ok: false, error: "vehicle_not_found" });
  });
});

describe("propose_record_done_work", () => {
  const ok = { vehicle: "KEP-12", occurredOn: "2026-09-30", odometer: 80000, description: "Замена лампочки", laborCost: 0 };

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
      laborCost: 0,
      parts: [],
    });
    const text = r.proposal.fields.map((f) => f.value).join(" | ");
    expect(text).toContain("Статус машины не изменится");
    expect(text).not.toContain("Сломана");
  });

  it("сервис, счёт, гарантия и сброс «Общего ТО» доезжают до payload", async () => {
    const r = await build("propose_record_done_work", {
      ...ok,
      laborCost: 120.5,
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
    [{ laborCost: undefined }],
    [{ laborCost: -1 }],
    [{ workWarrantyUntil: "скоро" }],
  ])("кривой ввод %j — отказ invalid_payload", async (bad) => {
    const r = await build("propose_record_done_work", { ...ok, ...bad });
    expect(r).toEqual({ ok: false, error: "invalid_payload" });
  });
});

describe("propose_report_breakdown — псевдоним создания ремонта", () => {
  it("один createRepair-вход: пробег машины, причина из reason, без targetStatus", async () => {
    const r = await build("propose_report_breakdown", { vehicle: "KEP-12", reason: "accident", comment: "Помят бампер", targetStatus: "in_maintenance" });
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
    const r = await build("propose_report_breakdown", { vehicle: "KEP-12", reason: "scheduled" });
    expect(r.ok && r.proposal.payload).toMatchObject({ cause: "breakdown", description: "Поломка" });
  });
});

describe("propose_start_repair / propose_complete_repair", () => {
  it("старт: берёт единственный новый ремонт → setRepairStage in_progress", async () => {
    repairsRows = [{ id: "r1", description: "Тормоза", status: "new", occurred_on: "2026-10-01" }];
    const r = await build("propose_start_repair", { vehicle: "KEP-12" });
    expect(r.ok && r.proposal.action).toBe("start_repair");
    expect(r.ok && r.proposal.payload).toEqual({ id: "r1", stage: "in_progress" });
    expect(r.ok && r.proposal.fields.map((f) => f.value).join(" | ")).toContain("На ремонте");
  });

  it("старт: нового ремонта нет (есть только в работе) — no_new_repair", async () => {
    repairsRows = [{ id: "r1", description: "Тормоза", status: "in_progress", occurred_on: "2026-10-01" }];
    expect(await build("propose_start_repair", { vehicle: "KEP-12" })).toEqual({ ok: false, error: "no_new_repair" });
  });

  it("завершение: только из «В работе»; поля завершения собраны", async () => {
    repairsRows = [
      { id: "r1", description: "Тормоза", status: "new", occurred_on: "2026-10-01" },
      { id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" },
    ];
    const r = await build("propose_complete_repair", {
      vehicle: "KEP-12",
      laborCost: 300,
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
        laborCost: 300,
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
    const r = await build("propose_complete_repair", { vehicle: "KEP-12" });
    expect(r.ok && r.proposal.payload).toEqual({ id: "r2", stage: "done", completion: {} });
  });

  it("завершение: нет ремонта в работе — no_in_progress_repair", async () => {
    repairsRows = [{ id: "r1", description: "Тормоза", status: "new", occurred_on: "2026-10-01" }];
    expect(await build("propose_complete_repair", { vehicle: "KEP-12" })).toEqual({
      ok: false,
      error: "no_in_progress_repair",
    });
  });

  it("два ремонта в работе — неоднозначность со списком; description сужает выбор", async () => {
    repairsRows = [
      { id: "r1", description: "Тормоза", status: "in_progress", occurred_on: "2026-10-01" },
      { id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" },
    ];
    const amb = await build("propose_complete_repair", { vehicle: "KEP-12" });
    expect(!amb.ok && amb.error).toMatch(/^repair_ambiguous: .*Тормоза.*Сцепление/);
    const one = await build("propose_complete_repair", { vehicle: "KEP-12", description: "сцепл" });
    expect(one.ok && (one.proposal.payload as { id: string }).id).toBe("r2");
  });

  it.each([
    [{ laborCost: -3 }],
    [{ finishedOdometer: -1 }],
    [{ occurredOn: "вчера" }],
    [{ workWarrantyUntil: "потом" }],
  ])("кривой ввод завершения %j — invalid_payload", async (bad) => {
    repairsRows = [{ id: "r2", description: "Сцепление", status: "in_progress", occurred_on: "2026-10-02" }];
    expect(await build("propose_complete_repair", { vehicle: "KEP-12", ...bad })).toEqual({
      ok: false,
      error: "invalid_payload",
    });
  });
});
