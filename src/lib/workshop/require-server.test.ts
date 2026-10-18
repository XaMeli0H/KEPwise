// Права страниц мастерской: право в ЛЮБОЙ организации фирмы открывает всю мастерскую,
// «только чтение» подписки гасит правку, ошибка хелпера — исключение, а не «нет права».
import { beforeEach, describe, expect, it, vi } from "vitest";

let rpcResult: Record<string, { data: unknown; error: { message: string } | null }> = {};
const rpc = vi.fn(async (fn: string) => rpcResult[fn] ?? { data: [], error: null });

vi.mock("server-only", () => ({}));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ rpc }) }));
vi.mock("@/lib/auth/session", () => ({
  canWrite: (s: { writable: boolean }) => s.writable,
  getSessionContext: async () => current,
  hasModuleAccess: (s: { viewActive: boolean }) => s.viewActive,
  hasOrgContext: () => hasOrg,
  moduleEditRightIgnoringScope: (s: { editActive: boolean; fleetEdit?: boolean }, module: string) =>
    module === "fleet" ? Boolean(s.fleetEdit) : s.editActive,
  SubscriptionReadOnlyError: class extends Error {
    readonly digest = "subscription_read_only";
  },
}));
vi.mock("@/lib/actions/explain-error", () => ({ explainDbError: () => "explained" }));

let hasOrg = true;
/** Сессия, которую видят гарды действий (`getSessionContext`). */
let current: unknown = null;

const { REPAIR_DB_CODES, requireRepairEntry, requireWorkshopEdit, workshopDbError, workshopPageRights } =
  await import("./require-server");

const session = (
  over: Partial<{
    viewActive: boolean;
    editActive: boolean;
    fleetEdit: boolean;
    writable: boolean;
    isPlatformAdmin: boolean;
    observerMode: boolean;
    membership: { is_owner: boolean; module_access: Record<string, string> } | null;
  }> = {},
) =>
  ({
    viewActive: false,
    editActive: false,
    writable: true,
    isPlatformAdmin: false,
    observerMode: false,
    membership: null,
    company: { id: "co1" },
    organization: { id: "org-sued", parent_id: "co1" },
    ...over,
  }) as never;

beforeEach(() => {
  rpcResult = {};
  rpc.mockClear();
  current = null;
});

const digestOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as { digest?: string }).digest ?? "threw";
  }
  return "ok";
};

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
    expect((await workshopPageRights(session({ isPlatformAdmin: true, observerMode: true }))).edit).toBe(false);
  });

  it("платформенный аккаунт в своей фирме без maintenance: edit — правки нет (как в базе)", async () => {
    // Мок moduleEditRightIgnoringScope ответил бы «да» платформе — решает членство.
    const own = session({ isPlatformAdmin: true, viewActive: true, editActive: true, membership: { is_owner: false, module_access: { maintenance: "view" } } });
    expect(await workshopPageRights(own)).toEqual({ companyId: "co1", view: true, edit: false });
    expect(rpc).toHaveBeenCalledWith("edit_company_ids", { p_module: "maintenance" });
  });

  it("платформенный аккаунт в своей фирме с maintenance: edit — правка есть без хелпера", async () => {
    const own = session({ isPlatformAdmin: true, viewActive: true, membership: { is_owner: false, module_access: { maintenance: "edit" } } });
    expect(await workshopPageRights(own)).toEqual({ companyId: "co1", view: true, edit: true });
    expect(rpc).not.toHaveBeenCalled();
  });
});

describe("requireRepairEntry — единственное исключение для «Автопарка» (спек § 4.5)", () => {
  it("fleet: edit без мастерской: завести ремонт можно, вести ремонт — нет", async () => {
    current = session({ fleetEdit: true });
    expect(await digestOf(requireRepairEntry())).toBe("ok");
    expect(await digestOf(requireWorkshopEdit())).toBe("forbidden");
  });

  it("ни мастерской, ни автопарка — отказ; право мастерской в другом депо фирмы пускает", async () => {
    current = session();
    expect(await digestOf(requireRepairEntry())).toBe("forbidden");
    rpcResult = { edit_company_ids: { data: ["co1"], error: null } };
    expect(await digestOf(requireRepairEntry())).toBe("ok");
    expect(await digestOf(requireWorkshopEdit())).toBe("ok");
  });

  it("подписка «только чтение» закрывает и исключение — своим кодом, а не «нет прав»", async () => {
    current = session({ fleetEdit: true, writable: false });
    expect(await digestOf(requireRepairEntry())).toBe("subscription_read_only");
  });

  it("платформа без поддержки через хелпер фирмы не проходит", async () => {
    current = session({ isPlatformAdmin: true, observerMode: true });
    rpcResult = { edit_company_ids: { data: ["co1"], error: null } };
    expect(await digestOf(requireRepairEntry())).toBe("forbidden");
    expect(rpc).not.toHaveBeenCalled();
  });

  it("платформенный аккаунт в своей фирме: членство без мастерской — отказ до базы", async () => {
    current = session({ isPlatformAdmin: true, editActive: true, membership: { is_owner: false, module_access: { fleet: "view" } } });
    expect(await digestOf(requireWorkshopEdit())).toBe("forbidden");
    expect(rpc).toHaveBeenCalledWith("edit_company_ids", { p_module: "maintenance" });
  });

  it("не вошёл — Unauthorized", async () => {
    current = null;
    hasOrg = false;
    expect(await digestOf(requireRepairEntry())).toBe("Unauthorized");
    hasOrg = true;
  });
});

describe("workshopDbError", () => {
  it("код функции ремонтов доезжает как есть (с пробелами по краям)", () => {
    for (const code of REPAIR_DB_CODES) expect(workshopDbError({ message: code, code: "P0001" }).digest).toBe(code);
    expect(workshopDbError({ message: " repair_wrong_stage\n" }).digest).toBe("repair_wrong_stage");
  });

  it("всё остальное — объяснение, сырой текст Postgres наружу не идёт", () => {
    const e = workshopDbError({ message: 'duplicate key value violates unique constraint "x"', code: "23505" });
    expect(e.digest).toBe("explained");
    // Код ремонта внутри чужого текста кодом не считается.
    expect(workshopDbError({ message: "ERROR: repair_wrong_stage at line 3" }).digest).toBe("explained");
    expect(workshopDbError({ message: "" }).digest).toBe("explained");
  });
});

// Оба хелпера одной волной (перф 16.10): правка спрашивается заранее, но её ответ решает
// только при разрешённом просмотре.
describe("workshopPageRights: просмотр и правка одной волной", () => {
  const silence = () => vi.spyOn(console, "error").mockImplementation(() => {});

  it("просмотр запрещён, хелпер правки упал — отказ без исключения", async () => {
    const spy = silence();
    rpcResult = {
      module_company_ids: { data: [], error: null },
      edit_company_ids: { data: null, error: { message: "boom" } },
    };
    expect(await workshopPageRights(session())).toEqual({ companyId: "co1", view: false, edit: false });
    spy.mockRestore();
  });

  it("просмотр разрешён, хелпер правки упал — исключение, а не «нет права»", async () => {
    const spy = silence();
    rpcResult = {
      module_company_ids: { data: ["co1"], error: null },
      edit_company_ids: { data: null, error: { message: "boom" } },
    };
    expect(await digestOf(workshopPageRights(session()))).not.toBe("ok");
    spy.mockRestore();
  });

  it("наблюдатель провайдера — хелпер правки не вызывается", async () => {
    rpcResult = { module_company_ids: { data: ["co1"], error: null } };
    expect(await workshopPageRights(session({ isPlatformAdmin: true, observerMode: true }))).toEqual({ companyId: "co1", view: true, edit: false });
    expect(rpc.mock.calls.map((c) => c[0])).not.toContain("edit_company_ids");
  });
});
