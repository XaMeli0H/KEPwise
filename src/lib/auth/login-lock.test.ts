import { afterEach, describe, expect, it, vi } from "vitest";
import { authCookieName, hasAuthCookie, loginLockDecision, type SessionRead } from "./login-lock";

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

describe("authCookieName — ключ куки этого проекта, как его строит supabase-js", () => {
  it("первая метка хоста Supabase", () => {
    expect(authCookieName("https://abcdefghijklmnopqrst.supabase.co")).toBe("sb-abcdefghijklmnopqrst-auth-token");
    expect(authCookieName("http://127.0.0.1:54321")).toBe("sb-127-auth-token");
  });

  it("адреса нет или он битый — ключа нет", () => {
    expect(authCookieName("")).toBeNull();
    expect(authCookieName("not a url")).toBeNull();
  });
});

describe("hasAuthCookie", () => {
  const CLOUD = "https://abcdefghijklmnopqrst.supabase.co";
  const KEY = "sb-abcdefghijklmnopqrst-auth-token";
  const c = (name: string, value = "x") => ({ name, value });

  afterEach(() => vi.unstubAllEnvs());

  it("кука сессии этого проекта — целиком или частями", () => {
    expect(hasAuthCookie([c(KEY)], CLOUD)).toBe(true);
    expect(hasAuthCookie([c(`${KEY}.0`), c(`${KEY}.1`)], CLOUD)).toBe(true);
    expect(hasAuthCookie([c("kepwise-locale"), c("sb-127-auth-token")], "http://127.0.0.1:54321")).toBe(true);
  });

  it("не кука сессии: пустая (стёрта middleware), code-verifier, не часть, чужие", () => {
    expect(hasAuthCookie([], CLOUD)).toBe(false);
    expect(hasAuthCookie([c(KEY, "")], CLOUD)).toBe(false);
    expect(hasAuthCookie([c(`${KEY}-code-verifier`)], CLOUD)).toBe(false);
    expect(hasAuthCookie([c(`${KEY}.01`), c(`${KEY}.x`), c(`${KEY}s`), c(`x${KEY}`)], CLOUD)).toBe(false);
  });

  it("кука другого проекта (осталась после смены адреса Supabase) — не наша сессия", () => {
    expect(hasAuthCookie([c("sb-oldprojectrefxxxxxx-auth-token"), c("sb-oldprojectrefxxxxxx-auth-token.0")], CLOUD)).toBe(false);
  });

  it("без адреса Supabase кука ничего не значит; по умолчанию адрес — из NEXT_PUBLIC_SUPABASE_URL", () => {
    expect(hasAuthCookie([c(KEY)], "")).toBe(false);
    vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", CLOUD);
    expect(hasAuthCookie([c(KEY)])).toBe(true);
    expect(hasAuthCookie([c("sb-127-auth-token")])).toBe(false);
  });
});
