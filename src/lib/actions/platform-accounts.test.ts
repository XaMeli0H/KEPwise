// U1 (/qa 28.09): сброс 2FA любому аккаунту из кабинета платформы — владельцу,
// человеку из двух фирм, провайдеру. Сторож держит обещания:
//  1. гард платформы с админского хоста — первым, до любого чтения;
//  2. свой фактор не сбрасывается (угнанный пароль снял бы защиту сам себе);
//  3. адрес с экрана подтверждения сверяется с аккаунтом — устаревший экран не сбросит не того;
//  4. след остаётся в журнале платформы И в журнале каждой фирмы аккаунта;
//  5. сброс владельцу админами фирмы не открыт (team.ts отвечает «через поддержку»).
import { beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";

const inserts: { table: string; payload: unknown }[] = [];
const deleted: string[] = [];
let userEmail = "boss@firma.de";
let factors = [{ id: "f1" }, { id: "f2" }];
const requirePlatform = vi.fn(async () => ({ userId: "platform-me" }));

function db() {
  return {
    from(table: string) {
      let payload: unknown = null;
      let ids: string[] | null = null;
      const rows = (): unknown[] => {
        if (table === "organization_members") return [{ organization_id: "depot-1" }, { organization_id: "firm-b" }];
        if (table === "organizations") {
          const all = [
            { id: "depot-1", name: "Depot", parent_id: "firm-a" },
            { id: "firm-a", name: "Firma A", parent_id: null },
            { id: "firm-b", name: "Firma B", parent_id: null },
          ];
          return ids ? all.filter((o) => ids!.includes(o.id)) : all;
        }
        return [];
      };
      const b = {
        select: () => b,
        eq: () => b,
        in: (_col: string, v: string[]) => {
          ids = v;
          return b;
        },
        maybeSingle: async () => ({ data: null, error: null }),
        insert: (p: unknown) => {
          payload = p;
          inserts.push({ table, payload });
          return Promise.resolve({ data: null, error: null });
        },
        then: (res: (v: unknown) => unknown) => Promise.resolve({ data: rows(), error: null }).then(res),
      };
      void payload;
      return b;
    },
    auth: {
      admin: {
        getUserById: async (id: string) => ({ data: { user: { id, email: userEmail } }, error: null }),
        mfa: {
          listFactors: async () => ({ data: { factors }, error: null }),
          deleteFactor: async ({ id }: { id: string }) => {
            deleted.push(id);
            return { error: null };
          },
        },
      },
    },
  };
}

vi.mock("@/lib/auth/platform-guard", () => ({ requirePlatform: () => requirePlatform() }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => db() }));
vi.mock("@/lib/auth/admin-users", () => ({ findUserIdByEmail: async () => "user-boss" }));

const { platformResetTwoFa, platformTwoFaLookup } = await import("./platform-accounts");

beforeEach(() => {
  inserts.length = 0;
  deleted.length = 0;
  userEmail = "boss@firma.de";
  factors = [{ id: "f1" }, { id: "f2" }];
  requirePlatform.mockClear();
});

describe("platformResetTwoFa", () => {
  it("снимает все факторы и пишет в журнал платформы и в журнал каждой фирмы", async () => {
    const r = await platformResetTwoFa("user-boss", "Boss@Firma.de ");
    expect(r).toEqual({ ok: true, factors: 2 });
    expect(deleted).toEqual(["f1", "f2"]);
    const log = inserts.find((i) => i.table === "platform_access_log")!.payload as Record<string, unknown>;
    expect(log).toMatchObject({ admin_user_id: "platform-me", organization_id: null, action: "two_fa_reset" });
    const audit = inserts.find((i) => i.table === "audit_log")!.payload as { organization_id: string; action: string; entity_id: string }[];
    expect(audit.map((a) => a.organization_id).sort()).toEqual(["firm-a", "firm-b"]);
    expect(audit.every((a) => a.action === "two_fa_reset" && a.entity_id === "user-boss")).toBe(true);
  });

  it("свой фактор — отказ, ничего не снято", async () => {
    const r = await platformResetTwoFa("platform-me", "me@kepwise.de");
    expect(r).toEqual({ ok: false, error: "platformTwoFaSelf" });
    expect(deleted).toEqual([]);
  });

  it("почта аккаунта сменилась после поиска — отказ, ничего не снято", async () => {
    userEmail = "new@firma.de";
    const r = await platformResetTwoFa("user-boss", "boss@firma.de");
    expect(r).toEqual({ ok: false, error: "platformTwoFaChanged" });
    expect(deleted).toEqual([]);
    expect(inserts).toEqual([]);
  });

  it("гард платформы — первым", async () => {
    requirePlatform.mockRejectedValueOnce(new Error("Forbidden"));
    await expect(platformResetTwoFa("user-boss", "boss@firma.de")).rejects.toThrow("Forbidden");
    expect(deleted).toEqual([]);
  });
});

describe("platformTwoFaLookup", () => {
  it("показывает фирмы (головные) и число факторов — видно, кого сбрасываем", async () => {
    const r = await platformTwoFaLookup("boss@firma.de");
    expect(r).toEqual({
      ok: true,
      account: { userId: "user-boss", email: "boss@firma.de", firms: ["Firma A", "Firma B"], factors: 2, isPlatformAdmin: false, self: false },
    });
  });
});

describe("сброс владельцу админами фирмы не открыт", () => {
  it("team.ts отвечает «через поддержку» для аккаунта не только этой фирмы", () => {
    const team = readFileSync("src/lib/actions/team.ts", "utf8");
    const reset = team.slice(team.indexOf("export async function resetMemberTwoFa"), team.indexOf("export async function changeMemberEmail"));
    expect(reset).toMatch(/requireAdminOnly\(\)/);
    expect(reset).toMatch(/errTwoFaResetViaSupport/);
  });
});
