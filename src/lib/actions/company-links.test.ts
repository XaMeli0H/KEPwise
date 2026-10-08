// Действия связки фирм (236): RPC зовутся клиентом СЕССИИ (с сервисной ролью
// verified_uid() = null и is_platform_admin() ложно — любая функция ответила бы
// forbidden), отказы базы доезжают кодом ActionError, мутации сбрасывают кэш.
import { beforeEach, describe, expect, it, vi } from "vitest";

type RpcResult = { data: unknown; error: { message: string; code?: string } | null };

const rpcCalls: { name: string; args: unknown }[] = [];
const inserts: { table: string; row: unknown }[] = [];
const adminRpcCalls: string[] = [];
const nameQueries: string[][] = [];
let rpcResult: RpcResult = { data: null, error: null };
let linkRows: unknown[] = [];
let linkReadError: { message: string; code?: string } | null = null;
let orgRows: { id: string; name: string }[] = [];
let session: Record<string, unknown> | null = null;
let platformOk = true;
let canWriteOk = true;
const revalidate = vi.fn();

function client() {
  return {
    rpc: async (name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      return rpcResult;
    },
    from(table: string) {
      const b = {
        select: () => b,
        or: () => b,
        eq: () => b,
        maybeSingle: async () => ({ data: linkReadError ? null : ((linkRows[0] as unknown) ?? null), error: linkReadError }),
        order: () => b,
        insert: async (row: unknown) => {
          for (const r of Array.isArray(row) ? row : [row]) inserts.push({ table, row: r });
          return { error: null };
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) =>
          resolve({ data: table === "company_links" ? linkRows : [], error: null }),
      };
      return b;
    },
  };
}

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidate(...a) }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => client() }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    rpc: async (name: string) => {
      adminRpcCalls.push(name);
      return { data: null, error: null };
    },
    from: () => {
      const b = {
        select: () => b,
        in: (_col: string, ids: string[]) => {
          nameQueries.push(ids);
          return b;
        },
        then: (resolve: (r: { data: unknown; error: null }) => unknown) => resolve({ data: orgRows, error: null }),
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/auth/platform-guard", () => ({
  requirePlatform: async () => {
    if (!platformOk) {
      const { ActionError } = await import("@/lib/actions/action-error");
      throw new ActionError("Forbidden");
    }
    return { userId: "admin-1", isPlatformAdmin: true };
  },
}));
vi.mock("@/lib/auth/session", () => ({
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  getSessionContext: async () => session,
  hasOrgContext: (s: { organization?: unknown; membership?: unknown; supportMode?: boolean } | null) =>
    Boolean(s?.organization && (s.membership || s.supportMode)),
  // Как настоящий canWrite: платформа биллингом не гейтится.
  assertCanWrite: (s: { isPlatformAdmin?: boolean }) => {
    if (!canWriteOk && !s.isPlatformAdmin) throw new Error("subscription_read_only");
  },
}));

const {
  proposeCompanyLink,
  respondCompanyLink,
  dissolveCompanyLink,
  platformDissolveCompanyLink,
  listCompanyLinks,
  listAllCompanyLinks,
} =
  await import("./company-links");

const owner = {
  userId: "u1",
  isPlatformAdmin: false,
  organization: { id: "org-a" },
  membership: { is_owner: true },
  company: { id: "comp-a", name: "A GmbH" },
};

async function codeOf(p: Promise<unknown>): Promise<string | null> {
  try {
    await p;
    return null;
  } catch (e) {
    return (e as { digest?: string }).digest ?? `plain:${(e as Error).message}`;
  }
}

beforeEach(() => {
  rpcCalls.length = 0;
  inserts.length = 0;
  adminRpcCalls.length = 0;
  nameQueries.length = 0;
  rpcResult = { data: null, error: null };
  linkRows = [];
  linkReadError = null;
  orgRows = [];
  session = owner;
  platformOk = true;
  canWriteOk = true;
  revalidate.mockClear();
});

describe("proposeCompanyLink", () => {
  it("не платформа -> Forbidden, база не тронута", async () => {
    platformOk = false;
    expect(await codeOf(proposeCompanyLink("a", "b"))).toBe("Forbidden");
    expect(rpcCalls).toEqual([]);
  });

  it("зовёт RPC клиентом сессии, пишет журнал платформы, сбрасывает кэш, отдаёт id", async () => {
    rpcResult = { data: "link-1", error: null };
    const r = await proposeCompanyLink("a", "b");
    expect(r).toEqual({ id: "link-1" });
    expect(rpcCalls).toEqual([{ name: "propose_company_link", args: { p_a: "a", p_b: "b" } }]);
    expect(adminRpcCalls).toEqual([]);
    // По записи на каждую сторону: админы обеих фирм видят действие провайдера.
    expect(inserts).toEqual([
      { table: "platform_access_log", row: { admin_user_id: "admin-1", organization_id: "a", action: "propose_company_link" } },
      { table: "platform_access_log", row: { admin_user_id: "admin-1", organization_id: "b", action: "propose_company_link" } },
    ]);
    expect(revalidate).toHaveBeenCalledWith("/", "layout");
  });

  it("отказ базы link_exists -> код lnkErr_link_exists, журнала нет", async () => {
    rpcResult = { data: null, error: { message: "link_exists", code: "23505" } };
    expect(await codeOf(proposeCompanyLink("a", "b"))).toBe("lnkErr_link_exists");
    expect(inserts).toEqual([]);
    expect(revalidate).not.toHaveBeenCalled();
  });
});

describe("proposeCompanyLink: пустой ответ базы", () => {
  it("RPC вернул null -> errSaveFailed, а не { id: null }", async () => {
    rpcResult = { data: null, error: null };
    expect(await codeOf(proposeCompanyLink("a", "b"))).toBe("errSaveFailed");
    expect(inserts).toEqual([]);
    expect(revalidate).not.toHaveBeenCalled();
  });
});

describe("respondCompanyLink", () => {
  it("успех: RPC сессии, revalidatePath('/', 'layout')", async () => {
    rpcResult = { data: "active", error: null };
    await respondCompanyLink("l1", true);
    expect(rpcCalls).toEqual([{ name: "respond_company_link", args: { p_link: "l1", p_accept: true } }]);
    expect(adminRpcCalls).toEqual([]);
    expect(revalidate).toHaveBeenCalledWith("/", "layout");
  });

  it("forbidden от базы -> lnkErr_forbidden (подтверждает только собственник)", async () => {
    rpcResult = { data: null, error: { message: "forbidden", code: "42501" } };
    expect(await codeOf(respondCompanyLink("l1", true))).toBe("lnkErr_forbidden");
    expect(revalidate).not.toHaveBeenCalled();
  });

  it("нет сессии -> Forbidden без обращения к базе", async () => {
    session = null;
    expect(await codeOf(respondCompanyLink("l1", true))).toBe("Forbidden");
    expect(rpcCalls).toEqual([]);
  });

  it("платформа без организации не подтверждает за собственника", async () => {
    session = { userId: "p", isPlatformAdmin: true, organization: null, membership: null };
    expect(await codeOf(respondCompanyLink("l1", true))).toBe("Forbidden");
    expect(rpcCalls).toEqual([]);
  });

  it("read-only фирма не подтверждает связку, но отклонить может", async () => {
    canWriteOk = false;
    expect(await codeOf(respondCompanyLink("l1", true))).toBe("plain:subscription_read_only");
    expect(rpcCalls).toEqual([]);
    await respondCompanyLink("l1", false);
    expect(rpcCalls).toEqual([{ name: "respond_company_link", args: { p_link: "l1", p_accept: false } }]);
  });
});

describe("dissolveCompanyLink", () => {
  it("успех: RPC сессии и сброс кэша", async () => {
    await dissolveCompanyLink("l1");
    expect(rpcCalls).toEqual([{ name: "dissolve_company_link", args: { p_link: "l1" } }]);
    expect(adminRpcCalls).toEqual([]);
    expect(revalidate).toHaveBeenCalledWith("/", "layout");
  });

  it("read-only фирма не разрывает связку", async () => {
    canWriteOk = false;
    expect(await codeOf(dissolveCompanyLink("l1"))).toBe("plain:subscription_read_only");
    expect(rpcCalls).toEqual([]);
  });

  it("платформа без организации через путь владельца -> Forbidden (нет гейта админ-хоста и журнала)", async () => {
    session = { userId: "p", isPlatformAdmin: true, organization: null, membership: null };
    expect(await codeOf(dissolveCompanyLink("l1"))).toBe("Forbidden");
    expect(rpcCalls).toEqual([]);
  });

  it("нет сессии -> Forbidden", async () => {
    session = null;
    expect(await codeOf(dissolveCompanyLink("l1"))).toBe("Forbidden");
    expect(rpcCalls).toEqual([]);
  });

  it("forbidden и link_closed от базы доезжают кодами", async () => {
    rpcResult = { data: null, error: { message: "forbidden", code: "42501" } };
    expect(await codeOf(dissolveCompanyLink("l1"))).toBe("lnkErr_forbidden");
    rpcResult = { data: null, error: { message: "link_closed", code: "P0001" } };
    expect(await codeOf(dissolveCompanyLink("l1"))).toBe("lnkErr_link_closed");
  });
});

describe("platformDissolveCompanyLink", () => {
  it("не платформа / не админ-хост -> Forbidden, база не тронута", async () => {
    platformOk = false;
    expect(await codeOf(platformDissolveCompanyLink("l1"))).toBe("Forbidden");
    expect(rpcCalls).toEqual([]);
  });

  it("RPC клиентом сессии, журнал на обе стороны, сброс кэша", async () => {
    linkRows = [{ company_a: "comp-a", company_b: "comp-b" }];
    await platformDissolveCompanyLink("l1");
    expect(rpcCalls).toEqual([{ name: "dissolve_company_link", args: { p_link: "l1" } }]);
    expect(adminRpcCalls).toEqual([]);
    expect(inserts).toEqual([
      { table: "platform_access_log", row: { admin_user_id: "admin-1", organization_id: "comp-a", action: "dissolve_company_link" } },
      { table: "platform_access_log", row: { admin_user_id: "admin-1", organization_id: "comp-b", action: "dissolve_company_link" } },
    ]);
    expect(revalidate).toHaveBeenCalledWith("/", "layout");
  });

  it("ошибка чтения сторон -> код, разрыва нет (fail closed)", async () => {
    linkReadError = { message: "boom", code: "XX000" };
    vi.spyOn(console, "error").mockImplementation(() => {});
    expect(await codeOf(platformDissolveCompanyLink("l1"))).toBeTruthy();
    expect(rpcCalls).toEqual([]);
    expect(inserts).toEqual([]);
    expect(revalidate).not.toHaveBeenCalled();
  });

  it("связки не видно -> lnkErr_not_found, разрыва нет", async () => {
    linkRows = [];
    expect(await codeOf(platformDissolveCompanyLink("l1"))).toBe("lnkErr_not_found");
    expect(rpcCalls).toEqual([]);
    expect(inserts).toEqual([]);
  });

  it("отказ базы -> код, журнала нет", async () => {
    linkRows = [{ company_a: "comp-a", company_b: "comp-b" }];
    rpcResult = { data: null, error: { message: "link_closed", code: "P0001" } };
    expect(await codeOf(platformDissolveCompanyLink("l1"))).toBe("lnkErr_link_closed");
    expect(inserts).toEqual([]);
    expect(revalidate).not.toHaveBeenCalled();
  });
});

describe("listCompanyLinks", () => {
  const row = (over: Record<string, unknown>) => ({
    id: "l1",
    company_a: "comp-a",
    company_b: "comp-b",
    status: "proposed",
    proposed_at: "2026-10-07T10:00:00Z",
    a_confirmed_at: "2026-10-07T11:00:00Z",
    b_confirmed_at: null,
    ...over,
  });

  it("без сессии или без фирмы -> Forbidden", async () => {
    session = null;
    expect(await codeOf(listCompanyLinks())).toBe("Forbidden");
    session = { ...owner, company: null };
    expect(await codeOf(listCompanyLinks())).toBe("Forbidden");
  });

  it("показывает вид со стороны активной фирмы: другая фирма, моя и чужая отметки", async () => {
    orgRows = [{ id: "comp-b", name: "B GmbH" }];
    linkRows = [row({})];
    const res = await listCompanyLinks();
    // Сервисный клиент просит название ТОЛЬКО другой стороны, не нашей и не лишних.
    expect(nameQueries).toEqual([["comp-b"]]);
    expect(res).toEqual([
      {
        id: "l1",
        status: "proposed",
        otherCompany: { id: "comp-b", name: "B GmbH" },
        myConfirmedAt: "2026-10-07T11:00:00Z",
        otherConfirmedAt: null,
        proposedAt: "2026-10-07T10:00:00Z",
      },
    ]);
  });

  it("активная фирма — сторона B: отметки меняются местами", async () => {
    orgRows = [{ id: "comp-a", name: "A GmbH" }];
    session = { ...owner, company: { id: "comp-b", name: "B GmbH" } };
    linkRows = [row({})];
    const [v] = await listCompanyLinks();
    expect(nameQueries).toEqual([["comp-a"]]);
    expect(v.otherCompany.id).toBe("comp-a");
    expect(v.myConfirmedAt).toBeNull();
    expect(v.otherConfirmedAt).toBe("2026-10-07T11:00:00Z");
  });

  it("связка не про нашу фирму отбрасывается; имя неизвестно -> пустая строка", async () => {
    linkRows = [row({ id: "x", company_a: "z1", company_b: "z2" }), row({ id: "ok" })];
    const res = await listCompanyLinks();
    expect(nameQueries).toEqual([["comp-b"]]);
    expect(res.map((v) => v.id)).toEqual(["ok"]);
    expect(res[0].otherCompany.name).toBe("");
  });

  it("нет связок -> пустой список без запроса имён", async () => {
    expect(await listCompanyLinks()).toEqual([]);
    expect(nameQueries).toEqual([]);
  });
});

describe("listAllCompanyLinks (кабинет)", () => {
  it("не платформа -> Forbidden", async () => {
    platformOk = false;
    expect(await codeOf(listAllCompanyLinks())).toBe("Forbidden");
  });

  it("платформе — все связки с именами обеих сторон", async () => {
    orgRows = [
      { id: "comp-a", name: "A GmbH" },
      { id: "comp-b", name: "B GmbH" },
    ];
    linkRows = [
      {
        id: "l1", company_a: "comp-a", company_b: "comp-b", status: "active",
        proposed_at: "t0", a_confirmed_at: "t1", b_confirmed_at: "t2",
      },
    ];
    const res = await listAllCompanyLinks();
    expect(res).toEqual([
      {
        id: "l1", status: "active", proposedAt: "t0",
        companyA: { id: "comp-a", name: "A GmbH", confirmedAt: "t1" },
        companyB: { id: "comp-b", name: "B GmbH", confirmedAt: "t2" },
      },
    ]);
  });
});
