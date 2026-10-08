// Организации фирмы читаются служебным ключом по id фирмы из сессии; не прочиталось —
// исключение (вызывающий закрывается отказом), а не пустой список.
import { beforeEach, describe, expect, it, vi } from "vitest";

const COMP = "aaaaaaaa-0000-4000-8000-000000000001";
const DEPOT = "aaaaaaaa-0000-4000-8000-0000000000a2";
let rows: { id: string }[] = [];
let error: { message: string } | null = null;
const ors: string[] = [];

vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    from: (table: string) => {
      const b = {
        select: () => b,
        or: (expr: string) => {
          ors.push(`${table}:${expr}`);
          return b;
        },
        then: (resolve: (r: unknown) => unknown) => resolve({ data: error ? null : rows, error }),
      };
      return b;
    },
  }),
}));

const { companyOrgIdsServer } = await import("./company-orgs-server");

beforeEach(() => {
  rows = [{ id: COMP }, { id: DEPOT }];
  error = null;
  ors.length = 0;
});

describe("companyOrgIdsServer", () => {
  it("головная и её локации одним запросом", async () => {
    expect(await companyOrgIdsServer(COMP)).toEqual([COMP, DEPOT]);
    expect(ors).toEqual([`organizations:id.eq.${COMP},parent_id.eq.${COMP}`]);
  });

  it("ошибка базы — исключение, не пустой список", async () => {
    error = { message: "down" };
    await expect(companyOrgIdsServer(COMP)).rejects.toThrow();
  });

  it("фирмы нет в ответе — исключение", async () => {
    rows = [{ id: DEPOT }];
    await expect(companyOrgIdsServer(COMP)).rejects.toThrow();
  });

  it("id не uuid — в строку фильтра не попадает", async () => {
    await expect(companyOrgIdsServer("x),id.neq.(y")).rejects.toThrow();
    expect(ors).toEqual([]);
  });
});
