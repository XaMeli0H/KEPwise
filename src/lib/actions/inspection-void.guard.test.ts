// Обход по ошибке (M1 ночного аудита 27.09): аннулирование с причиной вместо
// удаления, дата обхода — не в будущем; без права — ни одного запроса.
import { beforeEach, describe, expect, it, vi } from "vitest";

type Call = { table: string; op: string; payload?: unknown };
const calls: Call[] = [];
let canEdit = true;
let updatedRows: { id: string }[] = [{ id: "i1" }];

function fakeDb() {
  return {
    from(table: string) {
      const call: Call = { table, op: "select" };
      const builder = {
        select: () => builder,
        insert: (p: unknown) => { call.op = "insert"; call.payload = p; return builder; },
        update: (p: unknown) => { call.op = "update"; call.payload = p; return builder; },
        delete: () => { call.op = "delete"; return builder; },
        eq: () => builder,
        is: () => builder,
        maybeSingle: () => builder,
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => {
          calls.push(call);
          if (call.op === "update") return resolve({ data: updatedRows, error: null });
          return resolve({ data: { id: "v1" }, error: null });
        },
      };
      return builder;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/activity/track-server", () => ({ trackAction: vi.fn() }));
vi.mock("@/lib/fuel-audit/findings-server", () => ({ halvesBetween: () => [], recomputeFindingsQuietly: vi.fn() }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1",
    organization: { id: "org-1", timezone: "Europe/Berlin" },
    membership: { module_access: {} },
  }),
  hasOrgContext: () => true,
  canEditModule: () => canEdit,
}));

const actions = await import("./inspection");

beforeEach(() => {
  calls.length = 0;
  canEdit = true;
  updatedRows = [{ id: "i1" }];
});

describe("аннулирование обхода", () => {
  it("пишет только поля аннулирования и причину — строка остаётся", async () => {
    const r = await actions.voidInspection("i1", "v1", "  не та машина ");
    expect(r).toEqual({ ok: true });
    const upd = calls.find((c) => c.op === "update");
    expect(upd?.payload).toMatchObject({ voided_by: "u1", void_reason: "не та машина" });
    expect(Object.keys(upd?.payload as object).sort()).toEqual(["void_reason", "voided_at", "voided_by"]);
    expect(calls.some((c) => c.op === "delete")).toBe(false);
  });

  it("без причины — отказ до базы", async () => {
    const r = await actions.voidInspection("i1", "v1", "   ");
    expect(r).toEqual({ ok: false, error: "fuelVoidReasonRequired" });
    expect(calls).toEqual([]);
  });

  it("ноль строк — уже аннулирован (или отказ политики), а не «готово»", async () => {
    updatedRows = [];
    expect(await actions.voidInspection("i1", "v1", "дубль")).toEqual({ ok: false, error: "inspAlreadyVoided" });
  });

  it("без права — отказ и ни одного запроса", async () => {
    canEdit = false;
    const r = await actions.voidInspection("i1", "v1", "дубль");
    expect(r.ok).toBe(false);
    expect(calls).toEqual([]);
  });

  it("удаления обхода среди действий больше нет", () => {
    expect("deleteInspection" in actions).toBe(false);
  });
});

describe("дата обхода", () => {
  it("будущее — отказ до записи", async () => {
    await expect(
      actions.addInspection({ vehicleId: "v1", inspectedOn: "2062-09-27", equipment: {} }),
    ).rejects.toMatchObject({ digest: "date_in_future" });
    expect(calls).toEqual([]);
  });
});
