// Формы ответов — снятые с локального GoTrue v2.197 (13.11), см. шапку модуля.
import { describe, expect, it } from "vitest";
import { EMAIL_CHANGE_OUTCOME_KEY, redirectOutcome, verifyOutcome } from "./email-change-outcome";

const q = (s: string) => new URLSearchParams(s);

describe("verifyOutcome — ответ verifyOtp по token_hash", () => {
  it("сессия и пользователь — адрес сменён", () => {
    expect(verifyOutcome({ user: { id: "u1" }, session: { access_token: "x" }, error: null })).toBe("changed");
  });

  it("200 без пользователя и сессии — принята первая из двух ссылок", () => {
    // GoTrue: `{ msg: "Confirmation link accepted. Please proceed…", code: 200 }`.
    expect(verifyOutcome({ user: null, session: null, error: null })).toBe("confirmOther");
  });

  it("403 otp_expired — ссылка устарела или уже использована", () => {
    expect(verifyOutcome({ error: { code: "otp_expired", message: "Email link is invalid or has expired" } })).toBe(
      "invalid",
    );
  });

  it("500 с 23505 — адрес занял другой аккаунт", () => {
    expect(
      verifyOutcome({
        error: {
          code: "23505",
          message: 'duplicate key value violates unique constraint "users_email_partial_key"',
        },
      }),
    ).toBe("taken");
  });

  it("незнакомая ошибка — не «занят», а «запроси заново»", () => {
    expect(verifyOutcome({ error: { message: "Request timeout" } })).toBe("invalid");
  });
});

describe("redirectOutcome — страница как redirect_to шаблона Supabase по умолчанию", () => {
  it("implicit: токены во фрагменте — адрес сменён (сессию не ставим)", () => {
    expect(redirectOutcome(q(""), q("access_token=a&refresh_token=r&type=email_change"))).toBe("changed");
  });

  it("PKCE: ?code= — адрес сменён (код не обмениваем)", () => {
    expect(redirectOutcome(q("code=a65be619"), q(""))).toBe("changed");
  });

  it("#message — первая из двух ссылок", () => {
    expect(
      redirectOutcome(q(""), q("message=Confirmation+link+accepted.+Please+proceed+to+confirm+link+sent+to+the+other+email")),
    ).toBe("confirmOther");
  });

  it("otp_expired во фрагменте или в query — ссылка устарела", () => {
    const frag = "error=access_denied&error_code=otp_expired&error_description=Email+link+is+invalid+or+has+expired";
    expect(redirectOutcome(q(""), q(frag))).toBe("invalid");
    expect(redirectOutcome(q(frag), q(frag))).toBe("invalid");
  });

  it("server_error «Error confirm email» — адрес занят", () => {
    expect(
      redirectOutcome(q(""), q("error=server_error&error_code=unexpected_failure&error_description=Error+confirm+email")),
    ).toBe("taken");
  });

  it("email_exists — адрес занят", () => {
    expect(redirectOutcome(q("error=access_denied&error_code=email_exists"), q(""))).toBe("taken");
  });

  it("пустой адрес — признаков нет", () => {
    expect(redirectOutcome(q(""), q(""))).toBeNull();
  });
});

describe("EMAIL_CHANGE_OUTCOME_KEY", () => {
  it("у каждого исхода своя фраза", () => {
    expect(new Set(Object.values(EMAIL_CHANGE_OUTCOME_KEY)).size).toBe(4);
  });
});
