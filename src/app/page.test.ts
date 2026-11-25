import { beforeEach, describe, expect, it, vi } from "vitest";

let cookie: string | undefined;
let acceptLanguage: string | null = null;
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: (name: string) => (name === "kepwise-locale" && cookie ? { value: cookie } : undefined) }),
  headers: async () => new Headers(acceptLanguage ? { "accept-language": acceptLanguage } : {}),
}));
const redirect = vi.fn((to: string) => {
  throw new Error(`REDIRECT:${to}`);
});
vi.mock("next/navigation", () => ({ redirect: (to: string) => redirect(to) }));

const { default: RootPage } = await import("./page");

// Запасной выход корня: то же правило, что у proxy.ts (спек 2026-11-24-site-locale-urls).
describe("страница «/» — запасное перенаправление", () => {
  beforeEach(() => {
    cookie = undefined;
    acceptLanguage = null;
    redirect.mockClear();
  });

  it("без куки и без языка браузера — на /de", async () => {
    await expect(RootPage()).rejects.toThrow("REDIRECT:/de");
  });

  it("кука сильнее языка браузера", async () => {
    cookie = "ro";
    acceptLanguage = "pl-PL,pl;q=0.9";
    await expect(RootPage()).rejects.toThrow("REDIRECT:/ro");
  });

  it("без куки — язык браузера", async () => {
    acceptLanguage = "tr-TR,tr;q=0.9,en;q=0.8";
    await expect(RootPage()).rejects.toThrow("REDIRECT:/tr");
  });
});
