// addLinkedTeamMember: добавить в команду человека связанной фирмы по id аккаунта.
// Кандидата сервер проверяет заново (клиентскому userId не верим), письма нет, адрес
// чужого человека не читается и не возвращается; запись — тот же путь, что у
// приглашения существующего аккаунта (`company_set_member_access`).
import { beforeEach, describe, expect, it, vi } from "vitest";

const CAND = "00000000-0000-4000-8000-0000000000c1";
const STRANGER = "00000000-0000-4000-8000-0000000000d1";

let session: Record<string, unknown> | null = null;
let candidates: { userId: string; name: string; companyName: string }[] = [];
let candidatesError = false;
let rpcError: { message: string; code?: string } | null = null;
const rpcCalls: { name: string; args: Record<string, unknown> }[] = [];
const audits: Record<string, unknown>[] = [];
const emailProbe = vi.fn();
const emailLookup = vi.fn();
const invite = vi.fn();
const revalidate = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (...a: unknown[]) => revalidate(...a) }));
vi.mock("@/lib/site", () => ({ siteUrl: "https://example.test" }));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    rpc: async (name: string, args: Record<string, unknown>) => {
      rpcCalls.push({ name, args });
      return { data: null, error: rpcError };
    },
  }),
}));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { inviteUserByEmail: invite } },
    from: () => {
      const b: Record<string, unknown> = {};
      for (const op of ["select", "eq", "in", "limit", "not"]) b[op] = () => b;
      b.maybeSingle = async () => ({ data: null, error: null });
      b.then = (r: (v: unknown) => unknown) => r({ data: [], error: null });
      return b;
    },
  }),
}));
vi.mock("@/lib/auth/admin-users", () => ({
  probeEmailRegistered: emailProbe,
  findUserIdByEmail: emailLookup,
}));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async (e: Record<string, unknown>) => void audits.push(e) }));
vi.mock("@/lib/linked/team-candidates-server", () => ({
  loadLinkedTeamCandidates: async () => {
    if (candidatesError) throw new Error("boom");
    return candidates;
  },
}));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => session,
  isAdmin: () => false,
  isOwner: (s: { owner?: boolean }) => Boolean(s.owner),
  canEditModule: () => true,
  assertNotDemo: () => {},
  assertCanWrite: () => {},
  SubscriptionReadOnlyError: class extends Error {},
}));

const { addLinkedTeamMember } = await import("./team");

const base = {
  userId: "viewer",
  owner: false,
  isPlatformAdmin: false,
  organization: { id: "org-a" },
  company: { id: "comp-a" },
  depots: [{ id: "org-a" }, { id: "org-a2" }],
  membership: { module_access: { team: "edit", fleet: "edit" } },
};

beforeEach(() => {
  session = base;
  candidates = [{ userId: CAND, name: "Ana", companyName: "Firma B" }];
  candidatesError = false;
  rpcError = null;
  rpcCalls.length = 0;
  audits.length = 0;
  emailProbe.mockClear();
  emailLookup.mockClear();
  invite.mockClear();
  revalidate.mockClear();
});

describe("addLinkedTeamMember", () => {
  it("userId вне связанных фирм (связку разорвали) — свой код, ни одной записи, ни письма", async () => {
    const r = await addLinkedTeamMember({ userId: STRANGER, moduleAccess: { fleet: "view" } });
    expect(r).toEqual({ ok: false, error: "lnkErr_candidate_gone" });
    expect(rpcCalls).toHaveLength(0);
    expect(invite).not.toHaveBeenCalled();
  });

  it("не uuid — отказ до чтения чего-либо", async () => {
    const r = await addLinkedTeamMember({ userId: "x", moduleAccess: {} });
    expect(r.ok).toBe(false);
    expect(rpcCalls).toHaveLength(0);
  });

  it("кандидат — членство через company_set_member_access, без почты и без письма", async () => {
    const r = await addLinkedTeamMember({ userId: CAND, moduleAccess: { fleet: "view" }, depotIds: ["org-a"] });
    expect(r).toEqual({ ok: true });
    expect(rpcCalls).toEqual([
      { name: "company_set_member_access", args: { p_company: "comp-a", p_user: CAND, // p_attached: существующий аккаунт всегда прикреплённый — фирма не получает над ним
      // власти admin-API (смена почты, сброс 2FA, удаление), даже если других членств нет.
      p_access: { fleet: "view" }, p_depots: ["org-a"], p_attached: true } },
    ]);
    expect(emailProbe).not.toHaveBeenCalled();
    expect(emailLookup).not.toHaveBeenCalled();
    expect(invite).not.toHaveBeenCalled();
    expect(revalidate).toHaveBeenCalledWith("/settings/team");
    expect(JSON.stringify(r)).not.toContain(CAND);
  });

  it("не владелец не выдаёт «Администрирование»", async () => {
    await addLinkedTeamMember({ userId: CAND, moduleAccess: { fleet: "view", admin: "edit" } });
    expect((rpcCalls[0].args.p_access as Record<string, string>).admin).toBeUndefined();
  });

  it("без депо — текущее; в журнал доступа — «присоединён» без почты", async () => {
    await addLinkedTeamMember({ userId: CAND, moduleAccess: { fleet: "view" } });
    expect(rpcCalls[0].args.p_depots).toEqual(["org-a"]);
    expect(audits[0]).toMatchObject({ action: "account_attached", entityId: CAND });
    expect(JSON.stringify(audits[0])).not.toContain("@");
  });

  it("отказ базы — код причины, не сырой текст", async () => {
    rpcError = { message: "some unknown db failure" };
    const r = await addLinkedTeamMember({ userId: CAND, moduleAccess: { fleet: "view" } });
    // Неопознанный отказ — общий код, а не «emailExists» из пути приглашения по почте.
    expect(r).toEqual({ ok: false, error: "error" });
  });

  it("не удалось проверить кандидата — закрываемся", async () => {
    candidatesError = true;
    const r = await addLinkedTeamMember({ userId: CAND, moduleAccess: { fleet: "view" } });
    expect(r.ok).toBe(false);
    expect(rpcCalls).toHaveLength(0);
  });
});
