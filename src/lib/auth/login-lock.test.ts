import { describe, expect, it } from "vitest";
import { hasAuthCookie, loginLockDecision, type SessionRead } from "./login-lock";

describe("loginLockDecision — когда /login снимает крышку замка (ревью 29.11, №166)", () => {
  // [чтение сессии, кука сессии, ?signout=1] → [форма выхода, гость]
  const cases: Array<[SessionRead, boolean, boolean, boolean, boolean]> = [
    // Сессия есть: выход — формой; страница гостя до крышки не доходит (уводит в приложение).
    ["ok", true, false, false, false],
    ["ok", true, true, true, false],
    // Чтение упало (session_unavailable): не гость — ни крышку, ни замок не трогаем.
    ["failed", true, false, false, false],
    ["failed", true, true, true, false],
    ["failed", false, false, false, false],
    ["failed", false, true, true, false],
    // Сессии не прочитали, а кука есть (сервер авторизации лежит, access token протух).
    ["none", true, false, false, false],
    ["none", true, true, true, false],
    // Сессии точно нет: гость — крышка снимается, замок выключается.
    ["none", false, false, false, true],
    ["none", false, true, false, true],
  ];

  it.each(cases)("чтение %s, кука %s, ?signout=1 %s → форма выхода %s, гость %s", (read, authCookie, signout, signoutForm, guest) => {
    expect(loginLockDecision({ read, pending: false, authCookie, signout })).toEqual({ signoutForm, guest });
  });

  it("2FA не завершена — не гость; ?signout=1 даёт форму выхода", () => {
    expect(loginLockDecision({ read: "none", pending: true, authCookie: true, signout: true })).toEqual({ signoutForm: true, guest: false });
    expect(loginLockDecision({ read: "none", pending: true, authCookie: true, signout: false })).toEqual({ signoutForm: false, guest: false });
  });
});

describe("hasAuthCookie", () => {
  const c = (name: string, value = "x") => ({ name, value });

  it("кука сессии Supabase — целиком или частями", () => {
    expect(hasAuthCookie([c("sb-abcdefghijklmnopqrst-auth-token")])).toBe(true);
    expect(hasAuthCookie([c("sb-abcdefghijklmnopqrst-auth-token.0"), c("sb-abcdefghijklmnopqrst-auth-token.1")])).toBe(true);
    expect(hasAuthCookie([c("kepwise-locale"), c("sb-127-auth-token")])).toBe(true);
  });

  it("не кука сессии: пустая (стёрта middleware), code-verifier, чужие", () => {
    expect(hasAuthCookie([])).toBe(false);
    expect(hasAuthCookie([c("sb-abc-auth-token", "")])).toBe(false);
    expect(hasAuthCookie([c("sb-abc-auth-token-code-verifier")])).toBe(false);
    expect(hasAuthCookie([c("kepwise-locale"), c("sb-abc-auth-tokens"), c("xsb-abc-auth-token")])).toBe(false);
  });
});
