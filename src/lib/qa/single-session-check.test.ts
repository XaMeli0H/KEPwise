// Middleware проверяет сессию один раз на запрос. До 12.09 их было две
// (updateSession + повторный createServerClient с getUser), и на каждый из ~12
// запросов одной страницы (HTML + префетчи вкладок) уходило 24 вызова GoTrue —
// первое узкое место при 5+ людях онлайн.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("middleware: одна проверка сессии", () => {
  const src = readFileSync("src/middleware.ts", "utf8");

  it("не создаёт второй клиент Supabase", () => {
    expect(src).not.toMatch(/createServerClient/);
    expect(src).not.toMatch(/auth\.getUser\(/);
  });

  it("берёт пользователя из updateSession", () => {
    expect(src).toMatch(/const \{ response, userId, authError \} = await updateSession\(request\)/);
  });
});
