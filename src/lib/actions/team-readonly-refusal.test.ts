// changeMemberEmail / resetMemberTwoFa под read-only подпиской (17.11.2026): отказ значением
// `{ok:false}`, а не исключением — клиент поля не ловит throw и показывал экран ошибки.
import { describe, expect, it, vi } from "vitest";

class ReadOnly extends Error {
  readonly digest = "subscription_read_only";
}
vi.mock("next/cache", () => ({ revalidatePath: () => {} }));
vi.mock("@/lib/site", () => ({ siteUrl: "https://example.test" }));
vi.mock("@/lib/supabase/server", () => ({ createClient: async () => ({}) }));
vi.mock("@/lib/supabase/admin", () => ({ createAdminClient: () => ({}) }));
vi.mock("@/lib/audit/log", () => ({ recordAuditEvent: async () => {} }));
vi.mock("@/lib/auth/session", () => ({
  getSessionContext: async () => ({
    userId: "u1", owner: true, isPlatformAdmin: false,
    organization: { id: "org-a" }, depots: [{ id: "org-a" }], membership: { role: "admin", module_access: {} },
  }),
  isAdmin: () => true,
  isOwner: () => true,
  canEditModule: () => true,
  assertNotDemo: () => {},
  assertCanWrite: () => { throw new ReadOnly(); },
  SubscriptionReadOnlyError: ReadOnly,
}));

const { changeMemberEmail, resetMemberTwoFa } = await import("./team");

describe("действия аккаунта под read-only", () => {
  it("changeMemberEmail отказывает значением, не бросает", async () => {
    await expect(changeMemberEmail("m1", "a@b.de")).resolves.toEqual({ ok: false, error: "subscription_read_only" });
  });
  it("resetMemberTwoFa отказывает значением, не бросает", async () => {
    await expect(resetMemberTwoFa("m1")).resolves.toEqual({ ok: false, error: "subscription_read_only" });
  });
});
