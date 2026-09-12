// getSessionContext: сервер авторизации не ответил — сессия проверяется
// локально, человек не вылетает на /login; «сессии нет» — честный null.
// 12.09: под нагрузкой GoTrue отвечал 500, и вся компания видела форму входа.
import { AuthApiError, AuthSessionMissingError } from "@supabase/supabase-js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const auth = { getUser: vi.fn(), getClaims: vi.fn() };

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
});
