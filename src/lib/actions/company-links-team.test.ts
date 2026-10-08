// linkedTeamCandidates: гард «Команды» и то, что отдаётся наружу.
import { beforeEach, describe, expect, it, vi } from "vitest";

let session: Record<string, unknown> | null = null;
let canEditTeam = true;
let demo = false;
let readOnly = false;
const loader = vi.fn(async () => [{ userId: "u-2", name: "Ana", companyName: "Firma B" }]);

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({ marker: "session-client" }) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/auth/platform-guard", () => ({ requirePlatform: async () => ({}) }));
vi.mock("@/lib/linked/team-candidates-server", () => ({ loadLinkedTeamCandidates: loader }));
vi.mock("@/lib/auth/session", () => ({
  refuseEdit: (_s: unknown, code = "Forbidden") => Object.assign(new Error(code), { name: "ActionError", digest: code }),
  getSessionContext: async () => session,
  hasOrgContext: (s: { organization?: unknown } | null) => Boolean(s?.organization),
  isAdmin: (s: { admin?: boolean }) => Boolean(s.admin),
  canEditModule: (_s: unknown, m: string) => m === "team" && canEditTeam,
  assertNotDemo: () => {
    if (demo) throw new Error("demo");
  },
  assertCanWrite: () => {
    if (readOnly) throw new Error("subscription_read_only");
  },
}));

const { linkedTeamCandidates } = await import("./company-links");

const member = { userId: "u-1", organization: { id: "org-a" }, company: { id: "comp-a" }, depots: [], admin: false };

beforeEach(() => {
  session = member;
  canEditTeam = true;
  demo = false;
  readOnly = false;
  loader.mockClear();
});

describe("linkedTeamCandidates", () => {
  it("без сессии и без организации — Forbidden, чтение не начато", async () => {
    session = null;
    await expect(linkedTeamCandidates()).rejects.toMatchObject({ digest: "Forbidden" });
    expect(loader).not.toHaveBeenCalled();
  });

  it("нужно право «Команда»: без него и без админки — Forbidden", async () => {
    canEditTeam = false;
    await expect(linkedTeamCandidates()).rejects.toMatchObject({ digest: "Forbidden" });
    expect(loader).not.toHaveBeenCalled();
  });

  it("админ без отдельного права «Команда» проходит", async () => {
    canEditTeam = false;
    session = { ...member, admin: true };
    await expect(linkedTeamCandidates()).resolves.toHaveLength(1);
  });

  it("демо и фирма «только чтение» закрыты, как остальная «Команда»", async () => {
    demo = true;
    await expect(linkedTeamCandidates()).rejects.toThrow();
    demo = false;
    readOnly = true;
    await expect(linkedTeamCandidates()).rejects.toThrow();
    expect(loader).not.toHaveBeenCalled();
  });

  it("отдаёт ровно userId, имя и название фирмы; базу сессии передаёт загрузчику", async () => {
    const r = await linkedTeamCandidates();
    expect(Object.keys(r[0]).sort()).toEqual(["companyName", "name", "userId"]);
    expect(loader).toHaveBeenCalledWith(member, { marker: "session-client" });
  });
});
