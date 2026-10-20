// Свой пароль и своя почта входа (M3/M5, прогон 27.09). Supabase — заглушка:
// проверяем решения действия, а не GoTrue.
import { beforeEach, describe, expect, it, vi } from "vitest";

const NOW = Math.floor(Date.now() / 1000);

type Amr = { method: string; timestamp: number }[];
const state = {
  user: { id: "u1", email: "old@firma.de" } as { id: string; email: string } | null,
  amr: [] as Amr,
  aal: { currentLevel: "aal2", nextLevel: "aal2" } as { currentLevel: string; nextLevel: string },
  passwordCheck: "ok" as "ok" | "wrong" | "rate_limited" | "unavailable",
  prevSession: null as { user: { id: string }; access_token: string } | null,
  verifyResult: { user: { id: "u2", email: "new@firma.de" } } as { user: { id: string; email: string } | null },
  verifyError: null as { message: string } | null,
  demoOrg: false,
};
const updateUser = vi.fn(async () => ({ error: null }));
const adminUpdate = vi.fn(async () => ({ error: null }));
const adminSignOut = vi.fn(async () => ({ error: null }));
const sendEmail = vi.fn(async () => true);
const cookieDelete = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, delete: cookieDelete, set: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({ redirect: () => { throw new Error("NEXT_REDIRECT"); } }));
vi.mock("@/lib/email/send", () => ({ sendEmail: (...a: unknown[]) => sendEmail(...(a as [])) }));
vi.mock("@/lib/auth/verify-password", () => ({ verifyOwnPassword: async () => state.passwordCheck }));
vi.mock("@/lib/supabase/admin", () => ({
  createAdminClient: () => ({
    auth: { admin: { updateUserById: adminUpdate, signOut: adminSignOut } },
  }),
}));
vi.mock("@/lib/auth/session", async () => {
  const guard = await import("@/lib/demo/guard");
  return {
    ...guard,
    getSessionContext: async () => ({ email: state.user?.email ?? "", organization: { is_demo: state.demoOrg } }),
  };
});
vi.mock("@/lib/supabase/server", () => ({
  createClient: async () => ({
    auth: {
      getUser: async () => ({ data: { user: state.user } }),
      getClaims: async () => ({ data: { claims: { amr: state.amr } } }),
      getSession: async () => ({ data: { session: state.prevSession } }),
      updateUser,
      mfa: { getAuthenticatorAssuranceLevel: async () => ({ data: state.aal }) },
      verifyOtp: async () => ({ data: state.verifyResult, error: state.verifyError }),
      setSession: async () => ({ data: state.verifyResult, error: state.verifyError }),
    },
    from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { locale: "ru" } }) }) }) }),
  }),
}));

const { setInitialPassword, changeOwnPassword, changeOwnEmail, establishInviteSession, checkOwnPassword } = await import("./auth");

beforeEach(() => {
  state.user = { id: "u1", email: "old@firma.de" };
  state.amr = [{ method: "password", timestamp: NOW - 3600 }];
  state.aal = { currentLevel: "aal2", nextLevel: "aal2" };
  state.passwordCheck = "ok";
  state.prevSession = null;
  state.verifyResult = { user: { id: "u2", email: "new@firma.de" } };
  state.verifyError = null;
  state.demoOrg = false;
  updateUser.mockClear();
  adminUpdate.mockClear();
  adminSignOut.mockClear();
  sendEmail.mockClear();
  cookieDelete.mockClear();
});

describe("setInitialPassword — без старого пароля только по свежей ссылке", () => {
  it("сессия обычного входа паролем — отказ, пароль не меняется", async () => {
    // Кто сел за чужой открытый браузер, открывал /auth/callback и ставил свой пароль.
    const res = await setInitialPassword("новый-пароль");
    expect(res).toEqual({ ok: false, error: "errPasswordLinkOnly" });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("сессия из приглашения — пароль ставится", async () => {
    state.amr = [{ method: "invite", timestamp: NOW - 30 }];
    expect(await setInitialPassword("новый-пароль")).toEqual({ ok: true });
    expect(updateUser).toHaveBeenCalledTimes(1);
  });
});

describe("changeOwnPassword — старый пароль проверяется всегда", () => {
  it("неверный старый — отказ", async () => {
    state.passwordCheck = "wrong";
    expect(await changeOwnPassword("x", "новый-пароль")).toEqual({ ok: false, error: "wrongPassword" });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("проверить нечем (капча) и вход давний — не пропускаем, а просим войти заново", async () => {
    // До 27.09 здесь было «captcha — проверку мягко пропускаем».
    state.passwordCheck = "unavailable";
    expect(await changeOwnPassword("x", "новый-пароль")).toEqual({ ok: false, error: "errReauthRequired" });
    expect(updateUser).not.toHaveBeenCalled();
  });

  it("проверить нечем, но вход был только что — можно", async () => {
    state.passwordCheck = "unavailable";
    state.amr = [{ method: "password", timestamp: NOW - 60 }];
    expect(await changeOwnPassword("x", "новый-пароль")).toEqual({ ok: true });
  });
});

describe("changeOwnEmail — пароль, 2FA и письмо на старый адрес", () => {
  it("без пароля — отказ", async () => {
    expect(await changeOwnEmail("new@firma.de")).toEqual({ ok: false, error: "wrongPassword" });
    expect(adminUpdate).not.toHaveBeenCalled();
  });

  it("включена 2FA, а код в этой сессии не введён — отказ", async () => {
    state.aal = { currentLevel: "aal1", nextLevel: "aal2" };
    expect(await changeOwnEmail("new@firma.de", "pw")).toEqual({ ok: false, error: "errTwoFaCodeRequired" });
    expect(adminUpdate).not.toHaveBeenCalled();
  });

  it("всё верно — почта сменена, старый адрес получает письмо", async () => {
    expect(await changeOwnEmail("new@firma.de", "pw")).toEqual({ ok: true });
    expect(adminUpdate).toHaveBeenCalledWith("u1", { email: "new@firma.de", email_confirm: true });
    expect(sendEmail).toHaveBeenCalledTimes(1);
    expect((sendEmail.mock.calls[0] as unknown[])[0]).toBe("old@firma.de");
    expect(String((sendEmail.mock.calls[0] as unknown[])[2])).toContain("new@firma.de");
  });

  it("почта не ушла — смена всё равно состоялась (письмо best-effort)", async () => {
    sendEmail.mockResolvedValueOnce(false);
    expect(await changeOwnEmail("new@firma.de", "pw")).toEqual({ ok: true });
  });
});

describe("establishInviteSession — результат ссылки больше не теряется (M5)", () => {
  it("устаревшая ссылка — код для экрана «ссылка устарела», не сырой текст GoTrue", async () => {
    state.verifyError = { message: "Email link is invalid or has expired" };
    state.verifyResult = { user: null };
    expect(await establishInviteSession({ tokenHash: "h", type: "invite" })).toEqual({
      ok: false,
      error: "inviteLinkInvalid",
    });
  });

  it("в браузере был вошедший ДРУГОЙ человек — его сессия гасится, cookie фирмы сбрасывается", async () => {
    state.prevSession = { user: { id: "u1" }, access_token: "old-token" };
    const res = await establishInviteSession({ tokenHash: "h", type: "invite" });
    expect(res).toEqual({ ok: true, email: "new@firma.de" });
    expect(adminSignOut).toHaveBeenCalledWith("old-token", "local");
    expect(cookieDelete).toHaveBeenCalledWith("kepwise-active-org");
  });

  it("неизвестный тип ссылки — отказ", async () => {
    expect((await establishInviteSession({ tokenHash: "h", type: "phone_change" })).ok).toBe(false);
  });
});

describe("публичное демо (212) — общий аккаунт не меняют", () => {
  it("посетитель демо: пароль, почта и пароль «из письма» — отказ errDemoRestricted", async () => {
    state.user = { id: "demo", email: "demo@kepwise.invalid" };
    state.amr = [{ method: "invite", timestamp: NOW - 30 }];
    expect(await changeOwnPassword("x", "новый-пароль")).toEqual({ ok: false, error: "errDemoRestricted" });
    expect(await changeOwnEmail("me@firma.de", "pw")).toEqual({ ok: false, error: "errDemoRestricted" });
    expect(await setInitialPassword("новый-пароль")).toEqual({ ok: false, error: "errDemoRestricted" });
    expect(updateUser).not.toHaveBeenCalled();
    expect(adminUpdate).not.toHaveBeenCalled();
  });

  it("любой в демо-компании (например, поддержка) — тот же отказ", async () => {
    state.demoOrg = true;
    expect(await changeOwnPassword("x", "новый-пароль")).toEqual({ ok: false, error: "errDemoRestricted" });
    expect(updateUser).not.toHaveBeenCalled();
  });
});

describe("checkOwnPassword — пароль перед включением Face ID (§ 7)", () => {
  it("верный пароль — ok и почта входа из сессии, ничего не меняется", async () => {
    expect(await checkOwnPassword("pw")).toEqual({ ok: true, email: "old@firma.de" });
    expect(updateUser).not.toHaveBeenCalled();
    expect(adminUpdate).not.toHaveBeenCalled();
  });

  it("неверный пароль — wrongPassword", async () => {
    state.passwordCheck = "wrong";
    expect(await checkOwnPassword("pw")).toEqual({ ok: false, error: "wrongPassword" });
  });

  it("лимит попыток — loginErrorTooMany; проверка недоступна — отказ, не «ok»", async () => {
    state.passwordCheck = "rate_limited";
    expect(await checkOwnPassword("pw")).toEqual({ ok: false, error: "loginErrorTooMany" });
    state.passwordCheck = "unavailable";
    expect(await checkOwnPassword("pw")).toEqual({ ok: false, error: "error" });
  });

  it("без сессии — unauthorized", async () => {
    state.user = null;
    expect(await checkOwnPassword("pw")).toEqual({ ok: false, error: "unauthorized" });
  });

  it("демо-компания — errDemoRestricted", async () => {
    state.demoOrg = true;
    expect(await checkOwnPassword("pw")).toEqual({ ok: false, error: "errDemoRestricted" });
  });
});
