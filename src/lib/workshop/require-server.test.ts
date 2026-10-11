// Права страниц мастерской: право в ЛЮБОЙ организации фирмы открывает всю мастерскую,
// «только чтение» подписки гасит правку, ошибка хелпера — исключение, а не «нет права».
import { beforeEach, describe, expect, it, vi } from "vitest";

let rpcResult: Record<string, { data: unknown; error: { message: string } | null }> = {};
const rpc = vi.fn(async (fn: string) => rpcResult[fn] ?? { data: [], error: null });

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("@/lib/auth/session", () => ({
  canWrite: (s: { writable: boolean }) => s.writable,
  getSessionContext: async () => null,
  hasModuleAccess: (s: { viewActive: boolean }) => s.viewActive,
  hasOrgContext: () => true,
  moduleEditRightIgnoringScope: (s: { editActive: boolean }) => s.editActive,
  SubscriptionReadOnlyError: class extends Error {},
}));

const { workshopPageRights } = await import("./require-server");

const session = (over: Partial<{ viewActive: boolean; editActive: boolean; writable: boolean; isPlatformAdmin: boolean }> = {}) =>
  ({
    viewActive: false,
    editActive: false,
    writable: true,
    isPlatformAdmin: false,
    company: { id: "co1" },
    organization: { id: "org-sued", parent_id: "co1" },
    ...over,
  }) as never;

beforeEach(() => {
  rpcResult = {};
  rpc.mockClear();
});

describe("workshopPageRights", () => {
  it("право только в другом депо фирмы: просмотр и правка есть", async () => {
    rpcResult = {
      module_company_ids: { data: ["co1"], error: null },
      edit_company_ids: { data: ["co1"], error: null },
    };
    expect(await workshopPageRights(session())).toEqual({ companyId: "co1", view: true, edit: true });
  });

  it("право только на просмотр по фирме: правки нет", async () => {
    rpcResult = { module_company_ids: { data: ["co1"], error: null } };
    expect(await workshopPageRights(session())).toEqual({ companyId: "co1", view: true, edit: false });
  });

  it("подписка read_only при праве на правку: edit=false, view=true", async () => {
    expect(await workshopPageRights(session({ viewActive: true, editActive: true, writable: false }))).toEqual({
      companyId: "co1",
      view: true,
      edit: false,
    });
    expect(rpc).not.toHaveBeenCalled();
  });

  it("право в чужой фирме: ни просмотра, ни правки", async () => {
    rpcResult = {
      module_company_ids: { data: ["other"], error: null },
      edit_company_ids: { data: ["other"], error: null },
    };
    expect(await workshopPageRights(session())).toEqual({ companyId: "co1", view: false, edit: false });
  });

  it("ошибка хелпера — исключение, не «нет права»", async () => {
    rpcResult = { module_company_ids: { data: null, error: { message: "boom" } } };
    await expect(workshopPageRights(session())).rejects.toThrow();
  });

  it("платформа без поддержки не получает правку через хелпер", async () => {
    rpcResult = {
      module_company_ids: { data: ["co1"], error: null },
      edit_company_ids: { data: ["co1"], error: null },
    };
    expect((await workshopPageRights(session({ isPlatformAdmin: true }))).edit).toBe(false);
  });
});
