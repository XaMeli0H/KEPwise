// Ошибка чтения не должна выглядеть полным ответом: упавшая вторая страница журнала —
// это исключение, а не остаток по обрезанным строкам (fix round 1, I2).
import { describe, expect, it, vi } from "vitest";

const page = (n: number) => Array.from({ length: n }, (_, i) => ({ item_id: "i1", kind: "in", quantity: 1, unit_price: null, id: `m${i}` }));

/** Страницы по таблице: первая — полная (500), вторая — ошибка, если задано. */
let failTable: string | null = null;
let singleError = false;

function fakeDb() {
  return {
    from(table: string) {
      const b: Record<string, unknown> = {};
      for (const m of ["select", "eq", "neq", "in", "not", "order"]) b[m] = () => b;
      // range отдаёт ещё цепочку (дальше могут идти eq/neq), которую можно await.
      b.range = (from: number) => {
        const result =
          table === failTable && from > 0
            ? { data: null, error: { message: "boom page 2" } }
            : { data: from === 0 ? page(500) : [], error: null };
        const r: Record<string, unknown> = {};
        for (const m of ["eq", "neq", "in", "not", "order"]) r[m] = () => r;
        r.then = (resolve: (v: unknown) => unknown) => resolve(result);
        return r;
      };
      b.maybeSingle = async () =>
        singleError ? { data: null, error: { message: "boom single" } } : { data: null, error: null };
      (b as { then: unknown }).then = (resolve: (v: unknown) => unknown) => resolve({ data: [], error: null });
      return b;
    },
    rpc: async () => ({ data: [], error: null }),
  };
}

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => fakeDb() }));
vi.mock("@/lib/auth/authors", () => ({ authorNames: async () => new Map() }));

const stock = await import("./query");
const repairs = await import("@/lib/maintenance/query");
const { repairPickerVehicles } = repairs;

describe("ошибки чтения всплывают", () => {
  it("вторая страница журнала склада упала — getStockOverview отклоняется", async () => {
    failTable = "workshop_movements";
    await expect(stock.getStockOverview("c1")).rejects.toThrow(/boom page 2/);
  });

  it("вторая страница журнала проверок упала — getEquipmentList отклоняется", async () => {
    failTable = "workshop_equipment_checks";
    await expect(stock.getEquipmentList("c1")).rejects.toThrow(/boom page 2/);
  });

  it("вторая страница ремонтов упала — getCompanyRepairs отклоняется", async () => {
    failTable = "repairs";
    await expect(repairs.getCompanyRepairs("c1")).rejects.toThrow(/boom page 2/);
  });

  it("getRepair: нет строки — null, сбой базы — исключение", async () => {
    failTable = null;
    singleError = false;
    expect(await repairs.getRepair("c1", "r1")).toBeNull();
    singleError = true;
    await expect(repairs.getRepair("c1", "r1")).rejects.toThrow(/boom single/);
    singleError = false;
  });
});

describe("repairPickerVehicles", () => {
  const v = (id: string, archived: boolean) =>
    ({ vehicleId: id, plateNumber: id, make: "", model: "", year: null, organizationId: "o", locationLabel: "", currentOdometer: 0, status: "at_base", is_archived: archived }) as import("@/lib/maintenance/query").RepairVehicle;

  it("архивные машины в выбор не попадают, порядок сохраняется", () => {
    const list = [v("a", false), v("b", true), v("c", false)];
    expect(repairPickerVehicles(list).map((x) => x.vehicleId)).toEqual(["a", "c"]);
    expect(list).toHaveLength(3);
  });

  it("пустой список (нет права или нет машин) — пустой выбор, не ошибка", () => {
    expect(repairPickerVehicles([])).toEqual([]);
  });
});
