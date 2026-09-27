// Proxy (бывший middleware) проверяет сессию один раз на запрос. До 12.09 их было две
// (updateSession + повторный createServerClient с getUser), и на каждый из ~12
// запросов одной страницы (HTML + префетчи вкладок) уходило 24 вызова GoTrue —
// первое узкое место при 5+ людях онлайн.
import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("proxy: одна проверка сессии", () => {
  const src = readFileSync("src/proxy.ts", "utf8");

  it("не создаёт второй клиент Supabase", () => {
    expect(src).not.toMatch(/createServerClient/);
    expect(src).not.toMatch(/auth\.getUser\(/);
  });

  it("файл — src/proxy.ts с функцией proxy, а не устаревший middleware (Next 16)", () => {
    expect(existsSync("src/middleware.ts")).toBe(false);
    expect(src).toMatch(/export async function proxy\(/);
    expect(src).not.toMatch(/export (?:const )?runtime/);
  });

  it("берёт пользователя из updateSession", () => {
    expect(src).toMatch(/const \{ response, userId, authError \} = await updateSession\(request\)/);
  });
});
