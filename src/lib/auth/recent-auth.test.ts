import { describe, expect, it } from "vitest";
import { amrOf, isFreshLinkSession, isRecentLogin } from "./recent-auth";

const NOW = 1_790_000_000;

describe("isFreshLinkSession — пароль без старого только по свежей ссылке (M3, 27.09)", () => {
  it("приглашение и сброс пароля в течение часа — можно", () => {
    expect(isFreshLinkSession([{ method: "invite", timestamp: NOW - 120 }], NOW)).toBe(true);
    expect(isFreshLinkSession([{ method: "recovery", timestamp: NOW - 3000 }], NOW)).toBe(true);
    // Сброс с кодом 2FA: в amr и ссылка, и totp.
    expect(
      isFreshLinkSession([{ method: "totp", timestamp: NOW - 10 }, { method: "recovery", timestamp: NOW - 60 }], NOW),
    ).toBe(true);
  });

  it("обычный вход паролем — нельзя, даже только что", () => {
    // Иначе любой за чужим открытым браузером открывал /auth/callback и ставил свой пароль.
    expect(isFreshLinkSession([{ method: "password", timestamp: NOW - 5 }], NOW)).toBe(false);
    expect(isFreshLinkSession([{ method: "password", timestamp: NOW - 5 }, { method: "totp", timestamp: NOW }], NOW)).toBe(false);
  });

  it("ссылка старше часа — нельзя", () => {
    expect(isFreshLinkSession([{ method: "invite", timestamp: NOW - 3601 }], NOW)).toBe(false);
  });

  it("мусор в claims — не падаем и не пускаем", () => {
    expect(isFreshLinkSession(amrOf(null), NOW)).toBe(false);
    expect(isFreshLinkSession(amrOf({ amr: "invite" }), NOW)).toBe(false);
    expect(isFreshLinkSession(amrOf({ amr: [{ method: "invite" }] }), NOW)).toBe(false);
  });
});

describe("isRecentLogin — запасной путь, когда пароль проверить нечем", () => {
  it("вход 5 минут назад — свежий, час назад — нет", () => {
    expect(isRecentLogin([{ method: "password", timestamp: NOW - 300 }], NOW)).toBe(true);
    expect(isRecentLogin([{ method: "password", timestamp: NOW - 3600 }], NOW)).toBe(false);
    expect(isRecentLogin([], NOW)).toBe(false);
  });
});
