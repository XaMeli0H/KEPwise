// grantEmployeeAccess — единственный путь нового доступа (решение владельца 17.10):
// аккаунт выдаётся только сотруднику компании без аккаунта и не в архиве и сразу
// привязывается к карточке. Карточку сервер проверяет заново — id из браузера не
// доказывает ни принадлежность компании, ни «ещё без доступа».
import { beforeEach, describe, expect, it, vi } from "vitest";

const EMP = "00000000-0000-4000-8000-0000000000e1";
const NEW_USER = "00000000-0000-4000-8000-0000000000f1";

type EmpRow = { id: string; user_id: string | null; organization_id: string; full_name: string; archived_at: string | null };

let session: Record<string, unknown> | null = null;
let employees: EmpRow[] = [];
let linkResult: { data: { id: string }[] | null; error: { message: string; code?: string } | null } = { data: [], error: null };
const empQueries: { filters: [string, unknown][] }[] = [];
const updates: { patch: Record<string, unknown>; filters: [string, unknown][] }[] = [];
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const audits: Record<string, unknown>[] = [];
const emailProbe = vi.fn();
const emailLookup = vi.fn();
const invite = vi.fn();
const upserts: unknown[] = [];
const deletedUsers: string[] = [];
const memberDeletes: [string, unknown][][] = [];
let viewerIsAdmin = true;

vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/site", () => ({ siteUrl: "https://example.test" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return { data: null, error: null };
    },
    from: (table: string) => {
      expect(table).toBe("employees");
      const filters: [string, unknown][] = [];
      const b: Record<string, unknown> = {};
      b.select = () => b;
      // Привязка клиентом сессии у держателя одной «Команды» молча давала 0 строк (RLS) —
      // теперь пишет сервисный клиент; попытка записи здесь — регресс.
      b.update = () => {
        throw new Error("employees UPDATE must go through the service client");
      };
      for (const op of ["eq", "in", "is"]) b[op] = (col: string, v: unknown) => (filters.push([`${op}:${col}`, v]), b);
      b.maybeSingle = async () => {
        empQueries.push({ filters });
        const id = filters.find(([k]) => k === "eq:id")?.[1];
        const orgs = (filters.find(([k]) => k === "in:organization_id")?.[1] ?? []) as string[];
        return { data: employees.find((e) => e.id === id && orgs.includes(e.organization_id)) ?? null, error: null };
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { inviteUserByEmail: invite, deleteUser: async (id: string) => (deletedUsers.push(id), { error: null }) } },
    from: (table: string) => {
      const filters: [string, unknown][] = [];
      let patch: Record<string, unknown> | null = null;
      let del = false;
      const b: Record<string, unknown> = {};
      for (const op of ["select", "limit", "not"]) b[op] = () => b;
      for (const op of ["eq", "in", "is"]) b[op] = (col: string, v: unknown) => (filters.push([`${op}:${col}`, v]), b);
      b.update = (p: Record<string, unknown>) => ((patch = p), b);
      b.delete = () => ((del = true), b);
      b.upsert = async (v: unknown) => (upserts.push({ table, v }), { error: null });
      b.maybeSingle = async () => ({ data: null, error: null });
      b.then = (r: (v: unknown) => unknown) => {
        if (table === "employees" && patch) {
          updates.push({ patch, filters });
          return r(linkResult);
        }
        if (table === "organization_members" && del) {
          memberDeletes.push(filters);
          return r({ data: [], error: null });
        }
        return r({ data: [], error: null });
      };
      return b;
    },
  }),
}));
vi.mock("@/lib/auth/admin-users", () => ({ probeEmailRegistered: emailProbe, findUserIdByEmail: emailLookup }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: Record<string, unknown>) => void audits.push(e) }));
vi.mock("@/lib/linked/team-candidates-server", () => ({ loadLinkedTeamCandidates: async () => [] }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => session,
  isAdmin: () => viewerIsAdmin,
  isOwner: () => viewerIsAdmin,
  canEditModule: () => true,
  assertNotDemo: () => {},
  assertCanWrite: () => {},
  refuseEdit: () => new Error("Forbidden"),
  SubscriptionReadOnlyError: class extends Error {},
}));

const team = await import("./team");
const { grantEmployeeAccess } = team;

const base = {
  userId: "viewer",
  isPlatformAdmin: false,
  organization: { id: "org-a" },
  company: { id: "comp-a", name: "KEP Pilot" },
  profile: { full_name: "Ruslan K." },
  depots: [{ id: "org-a" }, { id: "org-a2" }],
  membership: { module_access: { admin: "edit" } },
};
const emp = (over: Partial<EmpRow> = {}): EmpRow => ({
  id: EMP,
  user_id: null,
  organization_id: "org-a2",
  full_name: "Ana Pop",
  archived_at: null,
  ...over,
});

beforeEach(() => {
  session = base;
  employees = [emp()];
  linkResult = { data: [{ id: EMP }], error: null };
  empQueries.length = 0;
  updates.length = 0;
  rpcCalls.length = 0;
  audits.length = 0;
  upserts.length = 0;
  deletedUsers.length = 0;
  memberDeletes.length = 0;
  viewerIsAdmin = true;
  emailProbe.mockReset().mockResolvedValue("absent");
  emailLookup.mockReset();
  invite.mockReset().mockResolvedValue({ data: { user: { id: NEW_USER } }, error: null });
});

const grant = (over: Record<string, unknown> = {}) =>
  grantEmployeeAccess({ employeeId: EMP, email: "ana@example.test", moduleAccess: { fleet: "view" }, ...over });

describe("grantEmployeeAccess: только из сотрудников", () => {
  it("свободного приглашения без карточки больше нет", () => {
    expect("inviteAccount" in team).toBe(false);
  });

  it("сотрудник из другой локации компании — приглашение, членство в его локации, связь и журнал", async () => {
    const r = await grant();
    expect(r).toEqual({ ok: true, invited: true });
    // Карточку искали только в локациях компании вызывающего.
    expect(empQueries[0].filters).toContainEqual(["in:organization_id", ["org-a", "org-a2"]]);
    // Имя — из карточки, не из браузера.
    expect(invite).toHaveBeenCalledWith("ana@example.test", expect.objectContaining({
      // Письмо-приглашение называет фирму и того, кто зовёт (supabase/templates/invite.html).
      data: { full_name: "Ana Pop", org_name: "KEP Pilot", invited_by: "Ruslan K." },
    }));
    expect(rpcCalls[0]).toMatchObject({ name: "company_set_member_access", args: { p_user: NEW_USER, p_depots: ["org-a2"] } });
    // Связь пишется только в пустую карточку — гонка не перетирает чужую.
    expect(updates[0].patch).toEqual({ user_id: NEW_USER, account_self_deleted_at: null });
    expect(updates[0].filters).toEqual(
      expect.arrayContaining([["eq:id", EMP], ["eq:organization_id", "org-a2"], ["is:user_id", null]]),
    );
    expect(audits[0]).toMatchObject({ action: "employee_access_granted", entityId: NEW_USER });
    expect(audits[0].payload).toMatchObject({ employeeId: EMP, depots: ["org-a2"] });
    expect(JSON.stringify(audits[0])).not.toContain("@");
  });

  it("выбранные депо доступа передаются как есть", async () => {
    await grant({ depotIds: ["org-a"] });
    expect(rpcCalls[0].args.p_depots).toEqual(["org-a"]);
  });

  it("сотрудник чужой компании — notFound, ни письма, ни записи", async () => {
    employees = [emp({ organization_id: "org-foreign" })];
    const r = await grant();
    expect(r).toEqual({ ok: false, error: "notFound" });
    expect(invite).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
    expect(updates).toHaveLength(0);
  });

  it("у сотрудника уже есть аккаунт — alreadyLinked до письма", async () => {
    employees = [emp({ user_id: "someone" })];
    const r = await grant();
    expect(r).toEqual({ ok: false, error: "alreadyLinked" });
    expect(invite).not.toHaveBeenCalled();
  });

  it("сотрудник в архиве — свой код, без письма", async () => {
    employees = [emp({ archived_at: "2026-10-01T00:00:00Z" })];
    const r = await grant();
    expect(r).toEqual({ ok: false, error: "errEmployeeArchived" });
    expect(invite).not.toHaveBeenCalled();
  });

  it("не uuid вместо сотрудника (свободная форма) — отказ до чтения", async () => {
    const r = await grantEmployeeAccess({ employeeId: "", email: "x@example.test", moduleAccess: {} });
    expect(r).toEqual({ ok: false, error: "notFound" });
    expect(empQueries).toHaveLength(0);
    expect(invite).not.toHaveBeenCalled();
  });

  it("гонка: карточку связали параллельно — alreadyLinked, новый аккаунт удалён (без карточки не остаётся)", async () => {
    linkResult = { data: [], error: null };
    const r = await grant();
    expect(r).toEqual({ ok: false, invited: false, error: "alreadyLinked" });
    expect(deletedUsers).toEqual([NEW_USER]);
    expect(audits).toHaveLength(0);
  });

  it("сбой привязки у прикреплённого аккаунта — снимаются только его членства в депо компании", async () => {
    emailProbe.mockResolvedValue("exists");
    emailLookup.mockResolvedValue(NEW_USER);
    linkResult = { data: null, error: { message: "boom" } };
    const r = await grant();
    expect(r).toEqual({ ok: false, invited: false, error: "error" });
    expect(deletedUsers).toHaveLength(0);
    expect(memberDeletes[0]).toEqual([["eq:user_id", NEW_USER], ["in:organization_id", ["org-a", "org-a2"]]]);
  });

  it("держатель одной «Команды и прав» (без Персонала/Автопарка) — карточка привязывается", async () => {
    viewerIsAdmin = false;
    session = { ...base, membership: { module_access: { team: "edit", fleet: "view" } } };
    const r = await grant({ moduleAccess: { fleet: "view" } });
    expect(r).toEqual({ ok: true, invited: true });
    expect(updates).toHaveLength(1);
    expect(updates[0].patch).toEqual({ user_id: NEW_USER, account_self_deleted_at: null });
    expect(deletedUsers).toHaveLength(0);
  });

  it("депо вне компании — notFound до письма", async () => {
    const r = await grant({ depotIds: ["org-a", "org-foreign"] });
    expect(r).toEqual({ ok: false, error: "notFound" });
    expect(invite).not.toHaveBeenCalled();
    expect(rpcCalls).toHaveLength(0);
  });

  it("пустая почта — понятный код, без письма", async () => {
    const r = await grant({ email: "  " });
    expect(r).toEqual({ ok: false, error: "accountEmailRequired" });
    expect(invite).not.toHaveBeenCalled();
  });

  it("существующий аккаунт вне компании — прикреплён без письма, invited:false", async () => {
    emailProbe.mockResolvedValue("exists");
    emailLookup.mockResolvedValue(NEW_USER);
    const r = await grant();
    expect(r).toEqual({ ok: true, invited: false });
    expect(invite).not.toHaveBeenCalled();
    expect(updates[0].patch).toEqual({ user_id: NEW_USER, account_self_deleted_at: null });
  });
});
