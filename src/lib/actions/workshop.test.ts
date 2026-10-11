// Ввод складских действий: битый id и дата из будущего отсекаются ДО базы
// понятным кодом, а не общей ошибкой Postgres (разбор Task 6, остаток).
import { beforeEach, describe, expect, it, vi } from "vitest";

const ITEM = "55555555-5555-4555-8555-555555555555";
const EQUIP = "66666666-6666-4666-8666-666666666666";
const COMPANY = "11111111-1111-4111-8111-111111111111";

let dbTouched = 0;
const inserts: { table: string; row: Record<string, unknown> }[] = [];

function fakeDb() {
  dbTouched++;
  return {
    from(table: string) {
      const b: Record<string, unknown> = {
        select: () => b,
        update: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: { id: ITEM }, error: null }),
        insert: (row: Record<string, unknown>) => {
          inserts.push({ table, row });
          return b;
        },
      };
      (b as { then: unknown }).then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: [{ id: ITEM }], error: null });
      return b;
    },
  };
}

vi.mock("server-only", () => ({}));
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/workshop/require-server", () => ({
  requireWorkshopEdit: async () => ({ userId: "u1", organization: { id: COMPANY, timezone: "Europe/Berlin" } }),
  workshopCompanyId: () => COMPANY,
}));

import {
  addEquipmentCheck,
  addMovement,
  archiveStockItem,
  restoreStockItem,
  reverseReceipt,
  setEquipmentStatus,
  updateEquipment,
} from "./workshop";

beforeEach(() => {
  dbTouched = 0;
  inserts.length = 0;
});

const today = () => new Date().toISOString().slice(0, 10);
const tomorrow = () => new Date(Date.now() + 2 * 86_400_000).toISOString().slice(0, 10);

describe("addMovement: ввод", () => {
  const ok = { itemId: ITEM, kind: "in" as const, quantity: 2, occurredOn: today() };

  it("нормальный приход записывается с этой фирмой", async () => {
    await expect(addMovement(ok)).resolves.toEqual({ ok: true });
    expect(inserts[0].row).toMatchObject({ company_id: COMPANY, item_id: ITEM });
  });

  it("не uuid в itemId — not_found до базы", async () => {
    await expect(addMovement({ ...ok, itemId: "abc" })).rejects.toMatchObject({ digest: "not_found" });
    expect(dbTouched).toBe(0);
  });

  it("дата в будущем — date_in_future до базы", async () => {
    await expect(addMovement({ ...ok, occurredOn: tomorrow() })).rejects.toMatchObject({ digest: "date_in_future" });
    expect(dbTouched).toBe(0);
  });

  it("несуществующая дата — errDateInvalid", async () => {
    await expect(addMovement({ ...ok, occurredOn: "2026-02-31" })).rejects.toMatchObject({ digest: "errDateInvalid" });
    await expect(addMovement({ ...ok, occurredOn: "вчера" })).rejects.toMatchObject({ digest: "errDateInvalid" });
    expect(dbTouched).toBe(0);
  });
});

describe("проверка оборудования и правки по id", () => {
  it("проверка из будущего и битый equipmentId отсекаются", async () => {
    const base = { equipmentId: EQUIP, checkedOn: today(), result: "passed" as const };
    await expect(addEquipmentCheck({ ...base, checkedOn: tomorrow() })).rejects.toMatchObject({ digest: "date_in_future" });
    await expect(addEquipmentCheck({ ...base, equipmentId: "x" })).rejects.toMatchObject({ digest: "not_found" });
    expect(dbTouched).toBe(0);
    await expect(addEquipmentCheck(base)).resolves.toEqual({ ok: true });
  });

  it("архив, возврат, правка и статус оборудования не принимают не-uuid", async () => {
    const eq = { name: "Домкрат" };
    await expect(archiveStockItem("1")).rejects.toMatchObject({ digest: "not_found" });
    await expect(restoreStockItem("1")).rejects.toMatchObject({ digest: "not_found" });
    await expect(updateEquipment("1", eq)).rejects.toMatchObject({ digest: "not_found" });
    await expect(setEquipmentStatus("1", "retired")).rejects.toMatchObject({ digest: "not_found" });
    expect(dbTouched).toBe(0);
    await expect(archiveStockItem(ITEM)).resolves.toEqual({ ok: true });
  });
});

describe("закупки (252): поставщик, вид прихода, отмена ошибки", () => {
  const base = { itemId: ITEM, quantity: 2, occurredOn: today() };

  it("приход: поставщик приводится в порядок, вид прихода записан явно", async () => {
    await expect(
      addMovement({ ...base, kind: "in", unitPrice: 8.4, supplier: "  A.T.U.   Berlin " }),
    ).resolves.toEqual({ ok: true });
    expect(inserts[0].row).toMatchObject({ supplier: "A.T.U. Berlin", is_adjustment: false });
  });

  it("«остаток / корректировка» — без поставщика это задаёт форма, а флаг доезжает", async () => {
    await addMovement({ ...base, kind: "in", isAdjustment: true });
    expect(inserts[0].row).toMatchObject({ supplier: "", is_adjustment: true });
  });

  it("расход: поставщик и вид прихода игнорируются (у базы на них CHECK)", async () => {
    await addMovement({ ...base, kind: "out", reason: "разлили", supplier: "ATU", isAdjustment: true });
    expect(inserts[0].row).toMatchObject({ supplier: "", is_adjustment: false });
  });

  it("поставщик длиннее 120 знаков — отказ до записи", async () => {
    await expect(addMovement({ ...base, kind: "in", supplier: "x".repeat(121) })).resolves.toEqual({
      ok: false,
      error: "wsErrSupplierLong",
    });
    expect(inserts).toHaveLength(0);
  });

  it("reverseReceipt: без причины — отказ; не uuid — not_found до базы", async () => {
    await expect(reverseReceipt({ movementId: ITEM, reason: "  " })).resolves.toEqual({
      ok: false,
      error: "wsErrReasonRequired",
    });
    await expect(reverseReceipt({ movementId: "abc", reason: "x" })).rejects.toMatchObject({ digest: "not_found" });
    expect(inserts).toHaveLength(0);
  });
});
