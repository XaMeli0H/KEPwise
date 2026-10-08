// signIn: `next` после входа — только свой сайт, и после нормализации пути (08.10).
// До фикса safeNextPath("/.//evil.com//attacker.example/x") возвращал "//evil.com/…",
// и вход уводил на чужой хост. Supabase — заглушка: проверяем адрес перехода.
import { beforeEach, describe, expect, it, vi } from "vitest";

const redirects: string[] = [];
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    redirects.push(to);
    throw new Error("NEXT_REDIRECT");
  },
}));
vi.mock("next/headers", () => ({
  // Активная локация в куке есть — ветка «кабинет платформы» не нужна.
  cookies: async () => ({ get: (n: string) => (n === "kepwise-active-org" ? { value: "H" } : undefined), delete: () => {}, set: () => {} }),
  headers: async () => new Headers({ host: "kepwise.de" }),
}));
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      signInWithPassword: async () => ({ data: { user: { id: "u1" } }, error: null }),
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: { currentLevel: "aal1", nextLevel: "aal1" } }) },
    },
  }),
}));

const { signIn } = await import("./auth");

const form = (next: string) => {
  const f = new FormData();
  f.set("email", "petru@kepwise.local");
  f.set("password", "x");
  f.set("next", next);
  return f;
};

beforeEach(() => {
  redirects.length = 0;
});

describe("signIn — next только своего сайта", () => {
  it("обычный путь сохраняется", async () => {
    await expect(signIn(form("/scheduling?week=2026-W41"))).rejects.toThrow("NEXT_REDIRECT");
    expect(redirects).toEqual(["/scheduling?week=2026-W41"]);
  });

  it("обход через нормализацию — на /fleet, не на чужой хост", async () => {
    for (const next of ["/.//evil.com//attacker.example/x", "/a/..//evil.com", "/%2e//evil.com"]) {
      redirects.length = 0;
      await expect(signIn(form(next))).rejects.toThrow("NEXT_REDIRECT");
      expect(redirects, next).toEqual(["/fleet"]);
    }
  });
});
