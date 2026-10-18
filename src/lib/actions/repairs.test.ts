// Действия ремонтов (спек 2026-10-11 § 3.4–3.6, § 4.5): право → подписка → функция
// базы → понятный код. Клиент базы подменён: проверяем, КУДА пошло действие и с
// чем, а переходы и статус машины решает SQL (миграция 248, свои smoke-секции).
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { SessionContext } from "@/types/database";

const HEAD = "11111111-1111-4111-8111-111111111111";
const DEPOT = "22222222-2222-4222-8222-222222222222";
const VEHICLE = "33333333-3333-4333-8333-333333333333";
const REPAIR = "44444444-4444-4444-8444-444444444444";
const ITEM = "55555555-5555-4555-8555-555555555555";
const PART = "66666666-6666-4666-8666-666666666666";
const NEW_ID = "77777777-7777-4777-8777-777777777777";

const rpcs: { fn: string; args: Record<string, unknown> }[] = [];
const inserts: { table: string; row: Record<string, unknown> }[] = [];
let rpcResult: { data: unknown; error: { message: string; code?: string } | null } = { data: NEW_ID, error: null };
/** Ответ хелперов RLS module_company_ids / edit_company_ids (право «Мастерская» по фирмам). */
let guardCompanies: string[] = [];
let guardError: { message: string; code?: string } | null = null;
const guardCalls: string[] = [];
/** Строка ремонта для чтения `vehicle_id` (след пробега при завершении). */
let repairRow: Record<string, unknown> | null = null;
/** Строка машины для нижней границы даты записанной работы (год выпуска). */
let vehicleRow: Record<string, unknown> | null = null;

function fakeDb() {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {
        select: () => b,
        insert: (row: Record<string, unknown>) => {
          inserts.push({ table, row });
          return b;
        },
        eq: () => b,
        maybeSingle: async () => ({
          data:
            table === "repairs" && repairRow
              ? repairRow
              : table === "vehicles" && vehicleRow
                ? vehicleRow
                : { id: ITEM },
          error: null,
        }),
        single: async () => ({ data: { id: ITEM }, error: null }),
      };
      // `await` без терминала (insert без select) тоже отвечает «записано».
      (b as { then: unknown }).then = (resolve: (v: unknown) => unknown) => resolve({ data: null, error: null });
      return b;
    },
    rpc: async (fn: string, args: Record<string, unknown>) => {
      if (fn === "module_company_ids" || fn === "edit_company_ids") {
        guardCalls.push(`${fn}:${args.p_module}`);
        return { data: guardError ? null : guardCompanies, error: guardError };
      }
      rpcs.push({ fn, args });
      return rpcResult;
    },
  };
}

const recompute = vi.fn(async () => {});
const writeTrace = vi.fn<(p: Record<string, unknown>) => Promise<null>>(async () => null);
vi.mock("@/lib/fleet/odometer-trace-server", () => ({
  writeOdometerTrace: (p: Record<string, unknown>) => writeTrace(p),
}));

vi.mock("server-only", () => ({}));
const revalidated: string[] = [];
vi.mock("next/cache", () => ({
  revalidatePath: (path: string, type?: string) => revalidated.push(type ? `${path}|${type}` : path),
  revalidateTag: () => {},
}));
vi.mock("next/headers", () => ({
  headers: async () => new Headers(),
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
const tracked: string[] = [];
vi.mock("@/lib/activity/track-server", () => ({
  trackAction: async (_s: unknown, name: string, result: string) => void tracked.push(`${name}:${result}`),
  errorResult: () => "error",
}));
vi.mock("@/lib/fuel-audit/findings-server", () => ({
  recomputeFindingsQuietly: (...a: unknown[]) => (recompute as (...x: unknown[]) => unknown)(...a),
  currentAndPreviousHalves: () => ["2026-H2"],
}));

let session: SessionContext;
vi.mock("@/lib/auth/session", async (orig) => ({
  ...(await orig<typeof import("@/lib/auth/session")>()),
  getSessionContext: async () => session,
}));

const repairs = await import("./repairs");
const workshop = await import("./workshop");

function sessionWith(
  access: Record<string, "view" | "edit">,
  opts: { accessLevel?: string; all?: boolean } = {},
): SessionContext {
  return {
    userId: "u1",
    organization: { id: DEPOT, parent_id: HEAD, timezone: "Europe/Berlin", is_demo: false },
    company: { id: HEAD },
    membership: { is_owner: false, module_access: access },
    isPlatformAdmin: false,
    observerMode: false,
    supportMode: false,
    profile: { locale: "de" },
    billing: { accessLevel: opts.accessLevel ?? "full" },
    scope: opts.all ? { all: true, eligible: true, orgIds: [HEAD, DEPOT], access: {} } : { all: false, eligible: true },
  } as unknown as SessionContext;
}

async function codeOf(p: Promise<unknown>): Promise<string> {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? (e as Error).message;
  }
  return "ok";
}

beforeEach(() => {
  rpcs.length = 0;
  inserts.length = 0;
  guardCompanies = [];
  guardError = null;
  guardCalls.length = 0;
  recompute.mockClear();
  writeTrace.mockClear();
  repairRow = null;
  vehicleRow = null;
  revalidated.length = 0;
  tracked.length = 0;
  rpcResult = { data: NEW_ID, error: null };
  session = sessionWith({ maintenance: "edit" });
});

const newRepair = { vehicleId: VEHICLE, odometer: 120000, description: " Bremse quietscht ", cause: "breakdown" as const };

describe("права и подписка", () => {
  it("без права на мастерскую и автопарк — forbidden, база не тронута", async () => {
    session = sessionWith({ hr: "edit" });
    expect(await codeOf(repairs.createRepair(newRepair))).toBe("forbidden");
    expect(await codeOf(repairs.setRepairStage({ id: REPAIR, stage: "in_progress" }))).toBe("forbidden");
    expect(rpcs).toEqual([]);
  });

  it("право только «смотреть» не пускает", async () => {
    session = sessionWith({ maintenance: "view", fleet: "view" });
    expect(await codeOf(repairs.createRepair(newRepair))).toBe("forbidden");
  });

  it("подписка read_only → SubscriptionReadOnlyError, ничего не записано", async () => {
    session = sessionWith({ maintenance: "edit" }, { accessLevel: "read_only" });
    expect(await codeOf(repairs.createRepair(newRepair))).toBe("subscription_read_only");
    expect(await codeOf(repairs.cancelRepair({ id: REPAIR, reason: "x" }))).toBe("subscription_read_only");
    expect(rpcs).toEqual([]);
  });

  it("право «Мастерская» выдано в другой локации фирмы — хелпер RLS пускает", async () => {
    session = sessionWith({ hr: "edit" });
    guardCompanies = [HEAD];
    expect(await repairs.createRepair(newRepair)).toEqual({ id: NEW_ID });
    expect(guardCalls).toEqual(["edit_company_ids:maintenance"]);
    await repairs.cancelRepair({ id: REPAIR, reason: "x" });
  });

  it("хелпер вернул другую фирму — forbidden", async () => {
    session = sessionWith({ hr: "edit" });
    guardCompanies = [DEPOT];
    expect(await codeOf(repairs.setRepairStage({ id: REPAIR, stage: "in_progress" }))).toBe("forbidden");
    expect(rpcs).toEqual([]);
  });

  it("ошибка хелпера — ошибка, а не «нет права»", async () => {
    session = sessionWith({ hr: "edit" });
    guardError = { message: "connection reset", code: "08006" };
    const code = await codeOf(repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: 1 }));
    expect(code).not.toBe("forbidden");
    expect(code).not.toBe("ok");
    expect(rpcs).toEqual([]);
  });

  it("blocked подписка закрывает запись и мастеру из другой локации", async () => {
    session = sessionWith({ hr: "edit" }, { accessLevel: "blocked" });
    guardCompanies = [HEAD];
    expect(await codeOf(repairs.createRepair(newRepair))).toBe("subscription_read_only");
    expect(rpcs).toEqual([]);
  });

  it("fleet-only: части и правка ремонта закрыты", async () => {
    session = sessionWith({ fleet: "edit" });
    expect(await codeOf(repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: 1 }))).toBe("forbidden");
    expect(await codeOf(repairs.addOneOffPart({ repairId: REPAIR, name: "x", quantity: 1, unit: "pcs", unitPrice: 1 }))).toBe("forbidden");
    expect(await codeOf(repairs.removeRepairPart(PART))).toBe("forbidden");
    expect(await codeOf(repairs.setPartPrice({ id: PART, unitPrice: 1 }))).toBe("forbidden");
    expect(await codeOf(repairs.updateRepair({ id: REPAIR, description: "x" }))).toBe("forbidden");
    expect(rpcs).toEqual([]);
  });

  it("read_only закрывает складские действия", async () => {
    session = sessionWith({ maintenance: "edit" }, { accessLevel: "read_only" });
    expect(await codeOf(repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: 1 }))).toBe("subscription_read_only");
    expect(await codeOf(repairs.removeRepairPart(PART))).toBe("subscription_read_only");
    expect(rpcs).toEqual([]);
  });

  it("createRepair с одним fleet: edit проходит", async () => {
    session = sessionWith({ fleet: "edit" });
    expect(await repairs.createRepair(newRepair)).toEqual({ id: NEW_ID });
    expect(rpcs).toEqual([
      {
        fn: "repair_create",
        args: { p_vehicle: VEHICLE, p_odometer: 120000, p_description: "Bremse quietscht", p_cause: "breakdown" },
      },
    ]);
  });

  it("setRepairStage с одним fleet: edit — отказ", async () => {
    session = sessionWith({ fleet: "edit" });
    expect(await codeOf(repairs.setRepairStage({ id: REPAIR, stage: "in_progress" }))).toBe("forbidden");
    expect(rpcs).toEqual([]);
  });

  it("deleteRepair доступен автору с одним fleet: edit — решает база", async () => {
    session = sessionWith({ fleet: "edit" });
    rpcResult = { data: null, error: null };
    await repairs.deleteRepair(REPAIR);
    expect(rpcs).toEqual([{ fn: "repair_delete", args: { p_repair: REPAIR } }]);
  });

  it("recordDoneWork — только мастерская, fleet не пускает", async () => {
    session = sessionWith({ fleet: "edit" });
    expect(
      await codeOf(
        repairs.recordDoneWork({
          vehicleId: VEHICLE,
          occurredOn: "2026-10-01",
          odometer: 100,
          description: "Öl",
          cause: "maintenance" as const, laborCost: 0,
          parts: [],
        }),
      ),
    ).toBe("forbidden");
  });

  it("«Все локации» правку не закрывает — как в инвентаре", async () => {
    session = sessionWith({ maintenance: "edit" }, { all: true });
    expect(await repairs.createRepair(newRepair)).toEqual({ id: NEW_ID });
  });
});

describe("коды базы", () => {
  it("repair_odometer_below_current доезжает как ActionError с тем же кодом", async () => {
    rpcResult = { data: null, error: { message: "repair_odometer_below_current", code: "P0001" } };
    expect(await codeOf(repairs.createRepair(newRepair))).toBe("repair_odometer_below_current");
  });

  it("repair_has_stock_history и служебные коды согласованности доезжают кодами", async () => {
    for (const code of ["repair_has_stock_history", "repair_vehicle_org_mismatch", "workshop_head_only"]) {
      rpcResult = { data: null, error: { message: code, code: "P0001" } };
      expect(await codeOf(repairs.deleteRepair(REPAIR))).toBe(code);
    }
  });

  it("cancelRepair не фильтрует по виду и этапу — это решает база", async () => {
    rpcResult = { data: null, error: null };
    await repairs.cancelRepair({ id: REPAIR, reason: "ошибочная запись" });
    expect(rpcs[0]).toEqual({ fn: "repair_cancel", args: { p_repair: REPAIR, p_reason: "ошибочная запись" } });
  });

  it("неизвестный отказ базы — объяснение, а не сырой текст", async () => {
    rpcResult = { data: null, error: { message: 'new row violates row-level security policy', code: "42501" } };
    expect(await codeOf(repairs.createRepair(newRepair))).toBe("errNoRightsHere");
  });

  it("после отказа базы статус машины не пересчитывается", async () => {
    rpcResult = { data: null, error: { message: "repair_wrong_stage", code: "P0001" } };
    await codeOf(repairs.setRepairStage({ id: REPAIR, stage: "done" }));
    expect(recompute).not.toHaveBeenCalled();
  });
});

describe("проверка ввода до базы", () => {
  it("пустая суть, пробег-мусор, чужая причина", async () => {
    expect(await codeOf(repairs.createRepair({ ...newRepair, description: "   " }))).toBe("errFieldMissing");
    expect(await codeOf(repairs.createRepair({ ...newRepair, odometer: -5 }))).toBe("odoBadReading");
    expect(await codeOf(repairs.createRepair({ ...newRepair, odometer: 1.5 }))).toBe("odoBadReading");
    expect(await codeOf(repairs.createRepair({ ...newRepair, cause: "x" as never }))).toBe("errValueUnsupported");
    expect(await codeOf(repairs.createRepair({ ...newRepair, vehicleId: "не-uuid" }))).toBe("not_found");
    expect(rpcs).toEqual([]);
  });

  it("отмена без причины — repair_reason_required до базы", async () => {
    expect(await codeOf(repairs.cancelRepair({ id: REPAIR, reason: "  " }))).toBe("repair_reason_required");
    expect(rpcs).toEqual([]);
  });

  it("количество запчасти должно быть больше нуля", async () => {
    expect(await codeOf(repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: 0 }))).toBe("errAmountInvalid");
    expect(await codeOf(repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: Number.NaN }))).toBe("errAmountInvalid");
    expect(rpcs).toEqual([]);
  });

  it("цена запчасти не бывает отрицательной", async () => {
    expect(await codeOf(repairs.setPartPrice({ id: PART, unitPrice: -1 }))).toBe("errAmountInvalid");
  });
});

describe("статус машины и пересчёт находок", () => {
  it("createRepair, setRepairStage, cancel, restore, delete пересчитывают находки по фирме", async () => {
    rpcResult = { data: { not_reverted: [] }, error: null };
    await repairs.setRepairStage({ id: REPAIR, stage: "in_progress" });
    rpcResult = { data: null, error: null };
    await repairs.cancelRepair({ id: REPAIR, reason: "ошиблись" });
    await repairs.restoreRepair(REPAIR);
    await repairs.deleteRepair(REPAIR);
    rpcResult = { data: NEW_ID, error: null };
    await repairs.createRepair(newRepair);
    expect(recompute).toHaveBeenCalledTimes(5);
    expect(recompute).toHaveBeenCalledWith(DEPOT, "Europe/Berlin", "repairs: status", { halves: ["2026-H2"] });
  });

  it("запчасти статус машины не меняют — находки не трогаем", async () => {
    rpcResult = { data: NEW_ID, error: null };
    await repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: 2 });
    expect(recompute).not.toHaveBeenCalled();
  });
});

describe("setRepairStage", () => {
  it("отмена идёт только через cancelRepair", async () => {
    expect(await codeOf(repairs.setRepairStage({ id: REPAIR, stage: "cancelled" }))).toBe("repair_wrong_stage");
    expect(rpcs).toEqual([]);
  });

  it("пустой id в ответе создания — сбой, а не строка «null»", async () => {
    rpcResult = { data: null, error: null };
    expect(await codeOf(repairs.createRepair(newRepair))).toBe("error");
  });

  it("шаг вперёд на «Завершён» несёт данные завершения и отдаёт неоткатившиеся пункты", async () => {
    rpcResult = {
      data: { not_reverted: [{ item_id: ITEM, title: "Ölwechsel", why: "moved_by_other" }] },
      error: null,
    };
    const r = await repairs.setRepairStage({
      id: REPAIR,
      stage: "done",
      completion: {
        occurredOn: "2026-10-10",
        laborCost: 80,
        isExternal: true,
        serviceName: " Autohaus ",
        invoiceNumber: "R-1",
        underWarranty: false,
        workWarrantyUntil: "2027-10-10",
        resetCounter: true,
        resetItemIds: [ITEM],
        comment: "",
        finishedOdometer: 120500,
      },
    });
    expect(r).toEqual({ notReverted: [{ itemId: ITEM, kind: "plan_item", title: "Ölwechsel", why: "moved_by_other" }] });
    expect(rpcs[0]).toEqual({
      fn: "repair_set_stage",
      args: {
        p_repair: REPAIR,
        p_stage: "done",
        p_payload: {
          occurred_on: "2026-10-10",
          labor_cost: 80,
          is_external: true,
          service_name: "Autohaus",
          invoice_number: "R-1",
          under_warranty: false,
          work_warranty_until: "2027-10-10",
          reset_counter: true,
          reset_item_ids: [ITEM],
          comment: "",
          finished_odometer: 120500,
        },
      },
    });
  });

  it("шаг без завершения — пустой payload и пустой список", async () => {
    rpcResult = { data: null, error: null };
    expect(await repairs.setRepairStage({ id: REPAIR, stage: "new" })).toEqual({ notReverted: [] });
    expect(rpcs[0].args).toEqual({ p_repair: REPAIR, p_stage: "new", p_payload: {} });
  });
});

describe("ответ {not_reverted} у правки, отмены и удаления (248)", () => {
  const NOT = {
    not_reverted: [
      { item_id: ITEM, title: "Bremsen", why: "moved_by_other" },
      { item_id: null, title: "", why: "counter_changed" },
    ],
  };
  const expected = [
    { itemId: ITEM, kind: "plan_item", title: "Bremsen", why: "moved_by_other" },
    { itemId: null, kind: "counter", title: "", why: "counter_changed" },
  ];

  it("updateRepair, cancelRepair, deleteRepair отдают неоткатившиеся пункты", async () => {
    rpcResult = { data: NOT, error: null };
    expect(await repairs.updateRepair({ id: REPAIR, resetItemIds: [] })).toEqual({ notReverted: expected });
    expect(await repairs.cancelRepair({ id: REPAIR, reason: "ошиблись" })).toEqual({ notReverted: expected });
    expect(await repairs.deleteRepair(REPAIR)).toEqual({ notReverted: expected });
  });

  it("ответ без пунктов или пустой — пустой список", async () => {
    rpcResult = { data: null, error: null };
    expect(await repairs.updateRepair({ id: REPAIR, description: "x" })).toEqual({ notReverted: [] });
    rpcResult = { data: { not_reverted: [] }, error: null };
    expect(await repairs.deleteRepair(REPAIR)).toEqual({ notReverted: [] });
  });

  it("repair_invalid_payload доезжает кодом", async () => {
    rpcResult = { data: null, error: { message: "repair_invalid_payload", code: "P0001" } };
    expect(await codeOf(repairs.deleteRepair(REPAIR))).toBe("repair_invalid_payload");
  });
});

describe("запчасти", () => {
  it("со склада: функция получает ремонт, позицию и количество", async () => {
    await repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: 3.5 });
    expect(rpcs[0]).toEqual({
      fn: "repair_add_stock_part",
      args: { p_repair: REPAIR, p_item: ITEM, p_quantity: 3.5 },
    });
  });

  it("разовая покупка, убрать, цена", async () => {
    await repairs.addOneOffPart({ repairId: REPAIR, name: " Schraube ", quantity: 2, unit: "pcs", unitPrice: 1.5, supplier: " Bauhaus " });
    expect(rpcs[0]).toEqual({
      fn: "repair_add_one_off_part",
      args: { p_repair: REPAIR, p_name: "Schraube", p_quantity: 2, p_unit: "pcs", p_unit_price: 1.5, p_supplier: "Bauhaus" },
    });
    rpcResult = { data: null, error: null };
    await repairs.removeRepairPart(PART);
    await repairs.setPartPrice({ id: PART, unitPrice: 12 });
    expect(rpcs[1]).toEqual({ fn: "repair_remove_part", args: { p_part: PART } });
    expect(rpcs[2]).toEqual({ fn: "repair_set_part_price", args: { p_part: PART, p_unit_price: 12 } });
  });

  it("repair_part_removed и repair_price_already_known доезжают кодами", async () => {
    rpcResult = { data: null, error: { message: "repair_part_removed", code: "P0001" } };
    expect(await codeOf(repairs.removeRepairPart(PART))).toBe("repair_part_removed");
    rpcResult = { data: null, error: { message: "repair_price_already_known", code: "P0001" } };
    expect(await codeOf(repairs.setPartPrice({ id: PART, unitPrice: 3 }))).toBe("repair_price_already_known");
  });
});

describe("цена разовой запчасти: пусто — «неизвестна»", () => {
  const base = { repairId: REPAIR, name: "Schraube", quantity: 1, unit: "pcs" as const };

  it("addOneOffPart: null и undefined уходят в базу как null, без errAmountInvalid", async () => {
    await repairs.addOneOffPart({ ...base, unitPrice: null });
    await repairs.addOneOffPart(base);
    expect(rpcs[0].args.p_unit_price).toBeNull();
    expect(rpcs[1].args.p_unit_price).toBeNull();
  });

  it("addOneOffPart: 0 — известная цена 0, отрицательная — отказ до базы", async () => {
    await repairs.addOneOffPart({ ...base, unitPrice: 0 });
    expect(rpcs[0].args.p_unit_price).toBe(0);
    expect(await codeOf(repairs.addOneOffPart({ ...base, unitPrice: -1 }))).toBe("errAmountInvalid");
    expect(rpcs).toHaveLength(1);
  });

  it("recordDoneWork: у разовой без цены unit_price не отправляется, 0 уходит как 0", async () => {
    const work = { vehicleId: VEHICLE, occurredOn: "2026-10-01", odometer: 1, description: "x", cause: "maintenance" as const, laborCost: 0 };
    await repairs.recordDoneWork({
      ...work,
      parts: [
        { source: "one_off", name: "A", quantity: 1, unitPrice: null },
        { source: "one_off", name: "B", quantity: 1, unitPrice: 0 },
      ],
    });
    const parts = (rpcs[0].args.p_payload as { parts: Record<string, unknown>[] }).parts;
    expect("unit_price" in parts[0]).toBe(false);
    expect(parts[1].unit_price).toBe(0);
    expect(await codeOf(repairs.recordDoneWork({ ...work, parts: [{ source: "one_off", name: "C", quantity: 1, unitPrice: -2 }] }))).toBe("errAmountInvalid");
  });
});

describe("нижняя граница даты записанной работы — год выпуска машины", () => {
  const work = { vehicleId: VEHICLE, odometer: 1, description: "x", cause: "maintenance" as const, laborCost: 0, parts: [] };

  it("дата раньше года до выпуска — отказ с годом, до базы", async () => {
    vehicleRow = { year: 2024 };
    expect(await codeOf(repairs.recordDoneWork({ ...work, occurredOn: "2006-03-01" }))).toBe("repairDateBeforeVehicle:2024");
    expect(rpcs).toEqual([]);
  });

  it("работа в год до выпуска проходит; год неизвестен — границы нет", async () => {
    vehicleRow = { year: 2024 };
    await repairs.recordDoneWork({ ...work, occurredOn: "2023-06-01" });
    vehicleRow = { year: null };
    await repairs.recordDoneWork({ ...work, occurredOn: "2006-03-01" });
    expect(rpcs.map((r) => r.fn)).toEqual(["repair_record_done", "repair_record_done"]);
  });
});

describe("единица и поставщик разовой запчасти доезжают до базы", () => {
  const work = { vehicleId: VEHICLE, occurredOn: "2026-10-01", odometer: 1, description: "x", cause: "maintenance" as const, laborCost: 0 };

  it("recordDoneWork: unit и supplier уходят в payload, без unit ключа нет", async () => {
    await repairs.recordDoneWork({
      ...work,
      parts: [
        { source: "one_off", name: "Öl", quantity: 2, unit: "liter", unitPrice: 5, supplier: " Shell " },
        { source: "one_off", name: "Schraube", quantity: 1 },
      ],
    });
    const parts = (rpcs[0].args.p_payload as { parts: Record<string, unknown>[] }).parts;
    expect(parts[0]).toMatchObject({ unit: "liter", supplier: "Shell" });
    expect("unit" in parts[1]).toBe(false);
  });

  it("recordDoneWork: чужая единица — отказ до базы", async () => {
    const bad = { source: "one_off", name: "x", quantity: 1, unit: "kg" } as unknown as Parameters<typeof repairs.recordDoneWork>[0]["parts"][number];
    expect(await codeOf(repairs.recordDoneWork({ ...work, parts: [bad] }))).toBe("errValueUnsupported");
    expect(rpcs).toEqual([]);
  });

  it("addOneOffPart: p_unit и p_supplier передаются", async () => {
    await repairs.addOneOffPart({ repairId: REPAIR, name: "Öl", quantity: 1, unit: "liter", unitPrice: null, supplier: " Shell " });
    expect(rpcs[0].args).toMatchObject({ p_unit: "liter", p_supplier: "Shell" });
  });
});

describe("recordDoneWork и updateRepair", () => {
  it("выполненная работа — payload ключами базы", async () => {
    const r = await repairs.recordDoneWork({
      vehicleId: VEHICLE,
      occurredOn: "2026-10-01",
      odometer: 99000,
      description: " Glühbirne ",
      cause: "maintenance" as const, laborCost: 0,
      underWarranty: true,
      resetCounter: false,
      resetItemIds: [],
      parts: [
        { source: "stock", itemId: ITEM, quantity: 1 },
        { source: "one_off", name: "Lampe", quantity: 1, unitPrice: 4, supplier: "" },
      ],
    });
    expect(r).toEqual({ id: NEW_ID });
    expect(rpcs[0].fn).toBe("repair_record_done");
    expect(rpcs[0].args.p_vehicle).toBe(VEHICLE);
    expect(rpcs[0].args.p_payload).toMatchObject({
      occurred_on: "2026-10-01",
      odometer: 99000,
      description: "Glühbirne",
      labor_cost: 0,
      under_warranty: true,
      reset_counter: false,
      reset_item_ids: [],
      parts: [
        { source: "stock", item_id: ITEM, quantity: 1 },
        { source: "one_off", name: "Lampe", quantity: 1, unit_price: 4, supplier: "" },
      ],
    });
  });

  // Стык с аудитом топлива (v0.68.0): статус машины записанная работа не двигает, но её пробег
  // может лечь точкой в журнал, а расход считается по журналу — как после обхода с показанием.
  it("recordDoneWork пишет пробег — находки топлива пересчитываются", async () => {
    await repairs.recordDoneWork({ vehicleId: VEHICLE, occurredOn: "2026-10-01", odometer: 1, description: "x", cause: "maintenance" as const, laborCost: 0, parts: [] });
    expect(recompute).toHaveBeenCalledTimes(1);
  });

  it("updateRepair: пересчёт только когда правят пробег", async () => {
    await repairs.updateRepair({ id: VEHICLE, description: "y" });
    expect(recompute).not.toHaveBeenCalled();
    await repairs.updateRepair({ id: VEHICLE, odometer: 60500 });
    expect(recompute).toHaveBeenCalledTimes(1);
  });

  it("дата не по формату — до базы", async () => {
    expect(
      await codeOf(
        repairs.recordDoneWork({ vehicleId: VEHICLE, occurredOn: "01.10.2026", odometer: 1, description: "x", cause: "maintenance" as const, laborCost: 0, parts: [] }),
      ),
    ).toBe("errDateInvalid");
    expect(rpcs).toEqual([]);
  });

  it("updateRepair: только заданные поля, ключами базы", async () => {
    rpcResult = { data: null, error: null };
    await repairs.updateRepair({ id: REPAIR, description: " новое ", laborCost: 10, underWarranty: false });
    expect(rpcs[0]).toEqual({
      fn: "repair_update",
      args: { p_repair: REPAIR, p_payload: { description: "новое", labor_cost: 10, under_warranty: false } },
    });
  });
});

describe("addMovement: расход — только свободный, с причиной, без машины", () => {
  const base = { itemId: ITEM, kind: "out" as const, quantity: 2, occurredOn: "2026-10-01" };

  it("расход без причины — отказ до записи", async () => {
    expect(await workshop.addMovement({ ...base, reason: "  " })).toEqual({ ok: false, error: "wsErrReasonRequired" });
    expect(inserts).toEqual([]);
  });

  it("расход пишется на фирму с причиной, цены и машины в строке нет", async () => {
    expect(await workshop.addMovement({ ...base, reason: " разлили ", unitPrice: 5 })).toEqual({ ok: true });
    expect(inserts).toHaveLength(1);
    expect(inserts[0].table).toBe("workshop_movements");
    expect(inserts[0].row).toMatchObject({ company_id: HEAD, item_id: ITEM, kind: "out", reason: "разлили", unit_price: null });
    expect(inserts[0].row).not.toHaveProperty("vehicle_id");
    expect(inserts[0].row).not.toHaveProperty("organization_id");
  });

  it("приход — как раньше: цена сохраняется, причина не нужна", async () => {
    expect(await workshop.addMovement({ ...base, kind: "in", unitPrice: 7 })).toEqual({ ok: true });
    expect(inserts[0].row).toMatchObject({ company_id: HEAD, kind: "in", unit_price: 7, reason: "" });
  });

  it("право на мастерскую обязательно", async () => {
    session = sessionWith({ fleet: "edit" });
    expect(await codeOf(workshop.addMovement({ ...base, reason: "x" }))).toBe("forbidden");
  });
});

describe("карточка машины обновляется после любого действия, меняющего её статус", () => {
  // Этап, отмена, возврат и удаление id машины не знают — обновляется дерево автопарка:
  // иначе карточка показывала «Сломана» и блок «Открытый ремонт» по закрытому ремонту.
  it.each([
    ["setRepairStage", () => repairs.setRepairStage({ id: REPAIR, stage: "in_progress" })],
    ["cancelRepair", () => repairs.cancelRepair({ id: REPAIR, reason: "ошибка" })],
    ["restoreRepair", () => repairs.restoreRepair(REPAIR)],
    ["deleteRepair", () => repairs.deleteRepair(REPAIR)],
    ["updateRepair", () => repairs.updateRepair({ id: REPAIR, odometer: 120500 })],
  ])("%s — дерево /fleet и дерево мастерской", async (_n, run) => {
    rpcResult = { data: { not_reverted: [] }, error: null };
    await run();
    expect(revalidated).toContain("/fleet|layout");
    expect(revalidated).toContain("/workshop|layout");
  });
});

describe("проверка ввода на сервере (A7)", () => {
  it("несуществующая дата (31 февраля) — errDateInvalid до базы, а не сырой отказ Postgres", async () => {
    const work = { vehicleId: VEHICLE, odometer: 1, description: "x", cause: "maintenance" as const, laborCost: 0, parts: [] };
    expect(await codeOf(repairs.recordDoneWork({ ...work, occurredOn: "2026-02-31" }))).toBe("errDateInvalid");
    expect(await codeOf(repairs.recordDoneWork({ ...work, occurredOn: "2026-10-01", workWarrantyUntil: "2027-02-30" }))).toBe(
      "errDateInvalid",
    );
    expect(await codeOf(repairs.updateRepair({ id: REPAIR, occurredOn: "2026-04-31" }))).toBe("errDateInvalid");
    expect(
      await codeOf(repairs.setRepairStage({ id: REPAIR, stage: "done", completion: { occurredOn: "2026-13-01" } })),
    ).toBe("errDateInvalid");
    expect(rpcs).toEqual([]);
    // Настоящая дата проходит.
    expect(await codeOf(repairs.recordDoneWork({ ...work, occurredOn: "2024-02-29" }))).toBe("ok");
  });

  it("штуки и комплекты — только целые, литры — дробные: разовая покупка", async () => {
    const part = { repairId: REPAIR, name: "Лампа", unitPrice: 1 };
    expect(await codeOf(repairs.addOneOffPart({ ...part, quantity: 0.5, unit: "pcs" }))).toBe("repairQtyWhole");
    expect(await codeOf(repairs.addOneOffPart({ ...part, quantity: 1.5, unit: "set" }))).toBe("repairQtyWhole");
    expect(rpcs).toEqual([]);
    expect(await codeOf(repairs.addOneOffPart({ ...part, quantity: 0.25, unit: "liter" }))).toBe("ok");
    expect(await codeOf(repairs.addOneOffPart({ ...part, quantity: 2, unit: "pcs" }))).toBe("ok");
  });

  it("записанная работа: разовая запчасть без единицы — это штуки (умолчание базы), дробь не проходит", async () => {
    const work = { vehicleId: VEHICLE, occurredOn: "2026-10-01", odometer: 1, description: "x", cause: "maintenance" as const, laborCost: 0 };
    const one = (quantity: number, unit?: "pcs" | "liter") => ({ source: "one_off" as const, name: "Масло", quantity, unit });
    expect(await codeOf(repairs.recordDoneWork({ ...work, parts: [one(0.5)] }))).toBe("repairQtyWhole");
    expect(await codeOf(repairs.recordDoneWork({ ...work, parts: [one(0.5, "pcs")] }))).toBe("repairQtyWhole");
    expect(rpcs).toEqual([]);
    expect(await codeOf(repairs.recordDoneWork({ ...work, parts: [one(0.5, "liter")] }))).toBe("ok");
  });

  it("разовая запчасть без названия — errFieldMissing, а не TypeError", async () => {
    const bad = { repairId: REPAIR, quantity: 1, unit: "pcs" } as unknown as Parameters<typeof repairs.addOneOffPart>[0];
    expect(await codeOf(repairs.addOneOffPart(bad))).toBe("errFieldMissing");
    expect(rpcs).toEqual([]);
  });
});

describe("addMovement: количество и цена проверяются на сервере (A7)", () => {
  const today = new Date().toISOString().slice(0, 10);
  const move = { itemId: ITEM, kind: "in" as const, occurredOn: today };

  it("ноль, минус, не число, бесконечность и слишком много — отказ до записи", async () => {
    for (const quantity of [0, -1, Number.NaN, Number.POSITIVE_INFINITY, 100_001, "2" as unknown as number]) {
      expect(await workshop.addMovement({ ...move, quantity })).toEqual({ ok: false, error: "errAmountInvalid" });
    }
    expect(inserts).toEqual([]);
  });

  it("количество — до сотых: 0,005 не превращается в запись с нулём", async () => {
    expect(await workshop.addMovement({ ...move, quantity: 0.004 })).toEqual({ ok: false, error: "errAmountInvalid" });
    expect(inserts).toEqual([]);
    expect(await workshop.addMovement({ ...move, quantity: 0.3 })).toEqual({ ok: true });
    expect(inserts[0].row.quantity).toBe(0.3);
  });

  it("цена прихода: отрицательная, не число и запредельная — отказ; до центов", async () => {
    for (const unitPrice of [-1, Number.NaN, Number.POSITIVE_INFINITY, 1_000_001]) {
      expect(await workshop.addMovement({ ...move, quantity: 1, unitPrice })).toEqual({ ok: false, error: "errAmountInvalid" });
    }
    expect(inserts).toEqual([]);
    expect(await workshop.addMovement({ ...move, quantity: 1, unitPrice: 12.345 })).toEqual({ ok: true });
    expect(inserts[0].row.unit_price).toBe(12.35);
    expect(await workshop.addMovement({ ...move, quantity: 1, unitPrice: 0 })).toEqual({ ok: true });
    expect(inserts[1].row.unit_price).toBe(0);
  });

  it("позиция, оборудование и разовая запчасть без названия — errFieldMissing, а не TypeError", async () => {
    const item = { category: "other", unit: "pcs", minQuantity: 0, compatibleModels: [] } as unknown as Parameters<typeof workshop.addStockItem>[0];
    expect(await workshop.addStockItem(item)).toEqual({ ok: false, error: "errFieldMissing" });
    expect(await workshop.updateStockItem(ITEM, item)).toEqual({ ok: false, error: "errFieldMissing" });
    const eq = {} as unknown as Parameters<typeof workshop.addEquipment>[0];
    expect(await workshop.addEquipment(eq)).toEqual({ ok: false, error: "errFieldMissing" });
    expect(await workshop.updateEquipment(ITEM, eq)).toEqual({ ok: false, error: "errFieldMissing" });
    expect(inserts).toEqual([]);
  });
});

describe("журнал действий (A8): каждое действие ремонта пишет своё имя", () => {
  it("отмена, возврат, удаление, правка и запчасти попадают в журнал — как создание и этап", async () => {
    await repairs.createRepair(newRepair);
    await repairs.setRepairStage({ id: REPAIR, stage: "in_progress" });
    await repairs.updateRepair({ id: REPAIR, description: "x" });
    await repairs.cancelRepair({ id: REPAIR, reason: "дубль" });
    await repairs.restoreRepair(REPAIR);
    await repairs.deleteRepair(REPAIR);
    await repairs.addStockPart({ repairId: REPAIR, itemId: ITEM, quantity: 1 });
    await repairs.addOneOffPart({ repairId: REPAIR, name: "Лампа", quantity: 1, unit: "pcs", unitPrice: 1 });
    await repairs.removeRepairPart(PART);
    await repairs.setPartPrice({ id: PART, unitPrice: 1 });
    expect(tracked).toEqual([
      "createRepair:ok",
      "setRepairStage:ok",
      "updateRepair:ok",
      "cancelRepair:ok",
      "restoreRepair:ok",
      "deleteRepair:ok",
      "addStockPart:ok",
      "addOneOffPart:ok",
      "removeRepairPart:ok",
      "setPartPrice:ok",
    ]);
  });

  it("отказ базы в журнал как успех не пишется", async () => {
    rpcResult = { data: null, error: { message: "repair_wrong_stage", code: "P0001" } };
    expect(await codeOf(repairs.cancelRepair({ id: REPAIR, reason: "x" }))).toBe("repair_wrong_stage");
    expect(await codeOf(repairs.removeRepairPart(PART))).toBe("repair_wrong_stage");
    expect(tracked).toEqual([]);
  });
});

describe("след источника пробега (спек 2026-10-17)", () => {
  it("createRepair пишет след repair_open с id нового ремонта", async () => {
    await repairs.createRepair({ ...newRepair, trackerToken: "tok", trackerFilled: true });
    expect(writeTrace).toHaveBeenCalledWith({
      orgId: DEPOT,
      vehicleId: VEHICLE,
      process: "repair_open",
      recordId: NEW_ID,
      odometer: 120000,
      token: "tok",
      filled: true,
      recordedBy: "u1",
    });
  });

  it("recordDoneWork пишет след repair_open", async () => {
    await repairs.recordDoneWork({
      vehicleId: VEHICLE,
      occurredOn: "2026-10-01",
      odometer: 119000,
      description: "Öl",
      cause: "breakdown",
      parts: [],
      trackerToken: "tok",
      trackerFilled: false,
    });
    expect(writeTrace).toHaveBeenCalledWith(
      expect.objectContaining({
        orgId: DEPOT,
        vehicleId: VEHICLE,
        process: "repair_open",
        recordId: NEW_ID,
        odometer: 119000,
        token: "tok",
        filled: false,
      }),
    );
  });

  it("setRepairStage с finishedOdometer пишет repair_finish; без него — нет", async () => {
    repairRow = { vehicle_id: VEHICLE, recorded_at: null, finished_at: null };
    await repairs.setRepairStage({
      id: REPAIR,
      stage: "done",
      completion: { finishedOdometer: 120500, trackerToken: "tok", trackerFilled: true },
    });
    expect(writeTrace).toHaveBeenCalledWith(
      expect.objectContaining({ process: "repair_finish", recordId: REPAIR, vehicleId: VEHICLE, odometer: 120500, filled: true }),
    );
    writeTrace.mockClear();
    await repairs.setRepairStage({ id: REPAIR, stage: "in_progress" });
    expect(writeTrace).not.toHaveBeenCalled();
  });

  it("токен и флаг не попадают в payload базы", async () => {
    repairRow = { vehicle_id: VEHICLE };
    await repairs.setRepairStage({ id: REPAIR, stage: "done", completion: { finishedOdometer: 5, trackerToken: "t" } });
    expect(JSON.stringify(rpcs.at(-1)?.args)).not.toContain("tracker");
  });

  it("updateRepair с новым пробегом дописывает след repair_open без токена (вручную)", async () => {
    repairRow = { vehicle_id: VEHICLE, odometer: 120000 };
    rpcResult = { data: { not_reverted: [] }, error: null };
    // Тот же пробег (правили только описание): след не трогаем.
    await repairs.updateRepair({ id: REPAIR, odometer: 120000, description: "x" });
    expect(writeTrace).not.toHaveBeenCalled();
    await repairs.updateRepair({ id: REPAIR, odometer: 121000 });
    expect(writeTrace).toHaveBeenCalledWith({
      orgId: DEPOT,
      vehicleId: VEHICLE,
      process: "repair_open",
      recordId: REPAIR,
      odometer: 121000,
      recordedBy: "u1",
    });
    writeTrace.mockClear();
    await repairs.updateRepair({ id: REPAIR, description: "x" });
    expect(writeTrace).not.toHaveBeenCalled();
  });

  it("отказ базы — следа нет", async () => {
    repairRow = { vehicle_id: VEHICLE };
    rpcResult = { data: null, error: { message: "repair_no_access" } };
    await codeOf(repairs.createRepair(newRepair));
    await codeOf(repairs.setRepairStage({ id: REPAIR, stage: "done", completion: { finishedOdometer: 5 } }));
    await codeOf(repairs.updateRepair({ id: REPAIR, odometer: 5 }));
    expect(writeTrace).not.toHaveBeenCalled();
  });
});
