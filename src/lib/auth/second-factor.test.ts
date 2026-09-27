// 2FA у тех, кто её включил, — условие работы (решение владельца 28.09).
// До этого гейт стоял только в оболочке (app)/layout: server action, вызванный
// напрямую, и выгрузки (route.ts) проходили на aal1 — пароль без кода.
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { secondFactorPending } from "./session";

describe("второй фактор", () => {
  it("фактор включён, код не введён (aal1) — не пускаем", () => {
    expect(secondFactorPending("aal1", true)).toBe(true);
  });
  it("фактор включён, код введён (aal2) — пускаем", () => {
    expect(secondFactorPending("aal2", true)).toBe(false);
  });
  it("фактора нет — 2FA только рекомендация (20.09), пускаем на aal1", () => {
    expect(secondFactorPending("aal1", false)).toBe(false);
  });
  it("уровень не прочитан, а фактор есть — не пускаем (fail-closed)", () => {
    expect(secondFactorPending(null, true)).toBe(true);
  });
});

describe("гейт стоит в сессии, а не только в оболочке", () => {
  const session = readFileSync("src/lib/auth/session.ts", "utf8");
  it("getSessionContext отдаёт null при незавершённом входе", () => {
    expect(session).toMatch(/if \(!userId \|\| pending\) return null;/);
  });
  it("/login ведёт такого человека на экран кода, а не на форму пароля", () => {
    const login = readFileSync("src/app/login/page.tsx", "utf8");
    expect(login).toMatch(/isSecondFactorPending\(\)/);
    expect(login).toMatch(/\/login\/2fa/);
  });
  it("на экране кода есть выход — иначе без телефона не уйти", () => {
    const page = readFileSync("src/app/login/2fa/page.tsx", "utf8");
    expect(page).toMatch(/action=\{signOut\}/);
  });
});
