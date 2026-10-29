// «Удалить» позицию склада (29.10, решение владельца: только при остатке 0). Удаление —
// это архив: журнал движений и партии остаются (append-only, HGB), позицию можно вернуть.
// Остаток сервер считает сам по журналу, не верит кнопке.
import { beforeEach, describe, expect, it, vi } from "vitest";

const ITEM = "55555555-5555-4555-8555-555555555555";
const COMPANY = "11111111-1111-4111-8111-111111111111";

let movements: { kind: "in" | "out"; quantity: number }[] = [];
let updates: Record<string, unknown>[] = [];
let ranges = 0;
let updatedRows: { id: string }[] = [{ id: ITEM }];

function fakeDb() {
  return {
    from(table: string) {
      let isUpdate = false;
      const b: Record<string, unknown> = {
        select: () => b,
        eq: () => b,
        order: () => b,
        range: () => {
          ranges++;
          return Promise.resolve({ data: table === "workshop_movements" ? movements : [], error: null });
        },
        update: (row: Record<string, unknown>) => {
          isUpdate = true;
          updates.push(row);
          return b;
        },
      };
      (b as { then: unknown }).then = (resolve: (v: unknown) => unknown) =>
        resolve({ data: isUpdate ? updatedRows : [], error: null });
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

import { deleteStockItem } from "./workshop";

beforeEach(() => {
  movements = [];
  updates = [];
  ranges = 0;
  updatedRows = [{ id: ITEM }];
});

describe("deleteStockItem", () => {
  it("остаток 0 после прихода и расхода — позиция уходит в архив", async () => {
    movements = [
      { kind: "in", quantity: 5 },
      { kind: "out", quantity: 5 },
    ];
    await expect(deleteStockItem(ITEM)).resolves.toEqual({ ok: true });
    expect(updates).toHaveLength(1);
    expect(updates[0]).toHaveProperty("archived_at");
  });

  it("позиция без движений (завели по ошибке) — тоже архив", async () => {
    await expect(deleteStockItem(ITEM)).resolves.toEqual({ ok: true });
    expect(updates).toHaveLength(1);
  });

  it("на складе ещё лежит — отказ словами, в базу не пишем", async () => {
    movements = [{ kind: "in", quantity: 4 }];
    await expect(deleteStockItem(ITEM)).resolves.toEqual({ ok: false, error: "wsErrItemNotEmpty" });
    expect(updates).toHaveLength(0);
  });

  it("остаток в минусе — тоже не 0, отказ", async () => {
    movements = [{ kind: "out", quantity: 1 }];
    await expect(deleteStockItem(ITEM)).resolves.toEqual({ ok: false, error: "wsErrItemNotEmpty" });
  });

  it("журнал читается страницами (растущая таблица)", async () => {
    await deleteStockItem(ITEM);
    expect(ranges).toBeGreaterThan(0);
  });

  it("ноль строк при записи — отказ политики, а не «удалено»", async () => {
    updatedRows = [];
    await expect(deleteStockItem(ITEM)).resolves.toEqual({ ok: false, error: "errNoRightsHere" });
  });

  it("битый id — not_found до базы", async () => {
    await expect(deleteStockItem("x")).rejects.toMatchObject({ digest: "not_found" });
    expect(ranges).toBe(0);
  });
});
