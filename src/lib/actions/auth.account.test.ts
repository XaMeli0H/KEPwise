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
  updateError: null as { message: string } | null,
  applyNow: false,
};
const updateUser = vi.fn(
  async (attrs?: { email?: string }) =>
    ({ data: { user: { id: "u1", email: state.applyNow && attrs?.email ? attrs.email : "old@firma.de" } }, error: state.updateError }) as {
      data: { user: { id: string; email: string } };
      error: { message: string } | null;
    },
);
const adminUpdate = vi.fn(async () => ({ error: null }));
const adminSignOut = vi.fn(async () => ({ error: null }));
const sendEmail = vi.fn(async () => true);
const cookieDelete = vi.fn();

vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, delete: cookieDelete, set: () => {} }),
  headers: async () => new Headers({ origin: "https://evil.example" }),
}));
// Клиент без сохранения сессии — для ссылки «смена почты» (confirmEmailChange).
const linkClient = {
  verify: { data: { user: null, session: null }, error: null } as {
    data: { user: unknown; session: unknown };
    error: { message: string; code?: string } | null;
  },
  options: null as unknown,
  signOut: vi.fn(async () => ({ error: null })),
};
vi.mock("@supabase/supabase-js", () => ({
  createClient: (_url: string, _key: string, options: unknown) => {
    linkClient.options = options;
    return { auth: { verifyOtp: async () => linkClient.verify, signOut: linkClient.signOut } };
  },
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

const { setInitialPassword, changeOwnPassword, changeOwnEmail, establishInviteSession, checkOwnPassword, confirmEmailChange } =
  await import("./auth");

beforeEach(() => {
  state.user = { id: "u1", email: "old@firma.de" };
  state.amr = [{ method: "password", timestamp: NOW - 3600 }];
  state.aal = { currentLevel: "aal2", nextLevel: "aal2" };
  state.passwordCheck = "ok";
  state.prevSession = null;
  state.verifyResult = { user: { id: "u2", email: "new@firma.de" } };
  state.verifyError = null;
  state.demoOrg = false;
  state.updateError = null;
  state.applyNow = false;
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

  it("всё верно — заявка своей сессией, а не служебным ключом; ждёт ссылки; старый адрес предупреждён", async () => {
    // До 13.11 служебный ключ ставил адрес «подтверждённым» сразу — захват чужого ящика.
    expect(await changeOwnEmail("new@firma.de", "pw")).toEqual({ ok: true, pending: true });
    expect(adminUpdate).not.toHaveBeenCalled();
    expect(updateUser).toHaveBeenCalledTimes(1);
    const [attrs, opts] = updateUser.mock.calls[0] as unknown as [object, { emailRedirectTo: string }];
    expect(attrs).toEqual({ email: "new@firma.de" });
    // Origin чужой — ссылка всё равно ведёт на свой сайт.
    expect(opts.emailRedirectTo).toMatch(/^https?:\/\/[^/]+\/auth\/email-change$/);
    expect(opts.emailRedirectTo).not.toContain("evil.example");
    expect(sendEmail).toHaveBeenCalledTimes(1);
    const [to, subject, html] = sendEmail.mock.calls[0] as unknown as [string, string, string];
    expect(to).toBe("old@firma.de");
    expect(html).toContain("new@firma.de");
    // Текст «запрошена смена», а не «изменена»: в окне ожидания старый адрес действует.
    expect(subject).toContain("запрошена");
  });

  it("тот же адрес — ничего не запрашиваем, без pending", async () => {
    expect(await changeOwnEmail(" Old@Firma.de ", "pw")).toEqual({ ok: true });
    expect(updateUser).not.toHaveBeenCalled();
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("адрес занят — emailExists, письма на старый адрес нет", async () => {
    state.updateError = { message: "A user with this email address has already been registered" };
    expect(await changeOwnEmail("taken@firma.de", "pw")).toEqual({ ok: false, error: "emailExists" });
    expect(sendEmail).not.toHaveBeenCalled();
  });

  it("неверный адрес — emailInvalid", async () => {
    state.updateError = { message: "Unable to validate email address: invalid format" };
    expect(await changeOwnEmail("not-an-email", "pw")).toEqual({ ok: false, error: "emailInvalid" });
  });

  it("GoTrue сменил адрес сразу (подтверждение в проекте выключено) — без pending, письмо «изменена»", async () => {
    state.applyNow = true;
    expect(await changeOwnEmail("new@firma.de", "pw")).toEqual({ ok: true });
    expect((sendEmail.mock.calls[0] as unknown as [string, string])[1]).toContain("изменена");
  });

  it("почта не ушла — заявка всё равно принята (письмо best-effort)", async () => {
    sendEmail.mockResolvedValueOnce(false);
    expect(await changeOwnEmail("new@firma.de", "pw")).toEqual({ ok: true, pending: true });
  });
});

describe("confirmEmailChange — ссылка из письма смены почты", () => {
  beforeEach(() => {
    linkClient.verify = { data: { user: null, session: null }, error: null };
    linkClient.signOut.mockClear();
  });

  it("адрес сменён — исход changed, сессия из ссылки сразу гасится и не сохраняется", async () => {
    linkClient.verify = { data: { user: { id: "u1" }, session: { access_token: "t" } }, error: null };
    expect(await confirmEmailChange("hash")).toEqual({ outcome: "changed" });
    expect(linkClient.options).toMatchObject({ auth: { persistSession: false } });
    expect(linkClient.signOut).toHaveBeenCalledWith({ scope: "local" });
  });

  it("принята первая из двух ссылок — confirmOther", async () => {
    expect(await confirmEmailChange("hash")).toEqual({ outcome: "confirmOther" });
    expect(linkClient.signOut).not.toHaveBeenCalled();
  });

  it("устарела — invalid; адрес занят — taken", async () => {
    linkClient.verify = { data: { user: null, session: null }, error: { message: "Email link is invalid or has expired", code: "otp_expired" } };
    expect(await confirmEmailChange("hash")).toEqual({ outcome: "invalid" });
    linkClient.verify = {
      data: { user: null, session: null },
      error: { message: 'duplicate key value violates unique constraint "users_email_partial_key"', code: "23505" },
    };
    expect(await confirmEmailChange("hash")).toEqual({ outcome: "taken" });
  });

  it("пустой хэш — invalid без похода в GoTrue", async () => {
    linkClient.options = null;
    expect(await confirmEmailChange("  ")).toEqual({ outcome: "invalid" });
    expect(linkClient.options).toBeNull();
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
