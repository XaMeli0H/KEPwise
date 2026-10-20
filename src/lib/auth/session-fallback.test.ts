// getSessionContext: сервер авторизации не ответил — сессия проверяется
// локально, человек не вылетает на /login; «сессии нет» — честный null.
// 12.09: под нагрузкой GoTrue отвечал 500, и вся компания видела форму входа.
import { AuthApiError, AuthSessionMissingError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const aal = vi.fn();
const auth = { getUser: vi.fn(), getClaims: vi.fn(), mfa: { getAuthenticatorAssuranceLevel: aal } };

// Любая цепочка .from().select().eq()… разрешается в { data: null }.
function chain(): unknown {
  const target = () => chain();
  return new Proxy(target, {
    get(_t, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: null, count: 0 });
      return () => chain();
    },
  });
}

vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({ auth, from: () => chain() }),
}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined }),
  headers: async () => new Headers(),
}));
vi.mock("@/lib/billing/alert-server", () => ({ notifyBillingReadError: vi.fn() }));

const { getSessionContext } = await import("./session");

describe("getSessionContext: запасной путь при сбое Auth", () => {
  beforeEach(() => {
    auth.getUser.mockReset();
    auth.getClaims.mockReset();
    aal.mockReset();
    aal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal1" }, error: null });
  });

  it("сервер авторизации упал, кука жива → сессия из локально проверенных claims", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("upstream", 500, "server_error") });
    auth.getClaims.mockResolvedValue({ data: { claims: { sub: "u-1", email: "p@k.local" } }, error: null });
    const s = await getSessionContext();
    expect(s?.userId).toBe("u-1");
    expect(s?.email).toBe("p@k.local");
  });

  it("сессии нет (AuthSessionMissingError) → null без локальной проверки", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new AuthSessionMissingError() });
    const s = await getSessionContext();
    expect(s).toBeNull();
    expect(auth.getClaims).not.toHaveBeenCalled();
  });

  // 20.10: удалённый или забаненный (удалил свой аккаунт) получает 403, а не
  // AuthSessionMissingError — его JWT на втором устройстве не должен собирать сессию.
  it.each([
    ["удалён", "user_not_found"],
    ["забанен", "user_banned"],
  ])("пользователь %s (403 %s) → null без локальной проверки", async (_what, code) => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("gone", 403, code) });
    expect(await getSessionContext()).toBeNull();
    expect(auth.getClaims).not.toHaveBeenCalled();
  });

  it("сервер упал и подпись не проверилась → null", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("upstream", 502, "server_error") });
    auth.getClaims.mockResolvedValue({ data: null, error: new AuthApiError("upstream", 502, "server_error") });
    expect(await getSessionContext()).toBeNull();
  });

  it("обычный путь: getUser ответил → getClaims не зовётся", async () => {
    auth.getUser.mockResolvedValue({ data: { user: { id: "u-2", email: "e@k.local" } }, error: null });
    const s = await getSessionContext();
    expect(s?.userId).toBe("u-2");
    expect(auth.getClaims).not.toHaveBeenCalled();
  });

  // 28.09: у кого 2FA включена, без кода не работает ничего — ни страниц, ни действий.
  it("фактор включён, код не введён (aal1) → null", async () => {
    auth.getUser.mockResolvedValue({
      data: { user: { id: "u-3", email: "f@k.local", factors: [{ status: "verified" }] } },
      error: null,
    });
    aal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null });
    expect(await getSessionContext()).toBeNull();
  });

  it("фактор включён, код введён (aal2) → сессия", async () => {
    auth.getUser.mockResolvedValue({
      data: { user: { id: "u-3", email: "f@k.local", factors: [{ status: "verified" }] } },
      error: null,
    });
    aal.mockResolvedValue({ data: { currentLevel: "aal2", nextLevel: "aal2" }, error: null });
    expect((await getSessionContext())?.userId).toBe("u-3");
  });

  it("фактор только начат (не подтверждён) — рекомендация, пускаем на aal1", async () => {
    auth.getUser.mockResolvedValue({
      data: { user: { id: "u-4", email: "g@k.local", factors: [{ status: "unverified" }] } },
      error: null,
    });
    expect((await getSessionContext())?.userId).toBe("u-4");
  });

  it("запасной путь: фактор из куки, код не введён → null", async () => {
    auth.getUser.mockResolvedValue({ data: { user: null }, error: new AuthApiError("upstream", 500, "server_error") });
    auth.getClaims.mockResolvedValue({ data: { claims: { sub: "u-5", email: "h@k.local" } }, error: null });
    aal.mockResolvedValue({ data: { currentLevel: "aal1", nextLevel: "aal2" }, error: null });
    expect(await getSessionContext()).toBeNull();
  });
});
