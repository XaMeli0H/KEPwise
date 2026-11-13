// Ссылка из письма «смена почты входа» → один из четырёх исходов для страницы
// /auth/email-change. Без I/O: и сервер (проверка token_hash), и браузер (фрагмент
// адреса, когда письмо ещё из шаблона Supabase по умолчанию) решают одной функцией.
//
// Формы ответов GoTrue сняты на локальном стенде (v2.197, 13.11):
// - POST /verify, адрес сменён — 200 с сессией и пользователем;
// - POST /verify, принята первая из двух ссылок («Secure email change» включён,
//   а «Confirm email» в облаке не отключён) — 200 `{ msg, code }` без пользователя;
//   supabase-js отдаёт это как `{ user: null, session: null, error: null }`;
// - устаревшая, использованная или чужая ссылка — 403 `otp_expired`;
// - адрес занят, пока заявка ждала, — 500 с текстом Postgres
//   `duplicate key value violates unique constraint "users_email_partial_key"` (код 23505);
// - GET /verify (шаблон по умолчанию) уже всё сделал и уводит на redirect_to:
//   успех — `#access_token=…&type=email_change` или `?code=…` (PKCE),
//   первая из двух — `#message=Confirmation link accepted…`,
//   отказ — `#error=access_denied&error_code=otp_expired…`,
//   занятый адрес — `#error=server_error&error_code=unexpected_failure&error_description=Error confirm email`.

export type EmailChangeOutcome = "changed" | "confirmOther" | "invalid" | "taken";

/** i18n-ключ фразы исхода — сырой текст GoTrue человеку не показываем. */
export const EMAIL_CHANGE_OUTCOME_KEY: Record<EmailChangeOutcome, string> = {
  changed: "emailChangeDone",
  confirmOther: "emailChangeConfirmOther",
  invalid: "emailChangeLinkInvalid",
  taken: "emailChangeTaken",
};

const TAKEN = /duplicate key|23505|email_exists|already (been )?registered|already exists/i;

/** Ответ verifyOtp({ token_hash, type: "email_change" }) → исход. */
export function verifyOutcome(res: {
  error?: { message?: string; code?: string | number | null } | null;
  user?: unknown;
  session?: unknown;
}): EmailChangeOutcome {
  if (res.error) {
    const text = `${res.error.code ?? ""} ${res.error.message ?? ""}`;
    return TAKEN.test(text) ? "taken" : "invalid";
  }
  // Ни пользователя, ни сессии без ошибки — GoTrue принял первую из двух ссылок.
  return res.user || res.session ? "changed" : "confirmOther";
}

/**
 * Страница открыта как redirect_to уже отработавшей ссылки GoTrue (шаблон по
 * умолчанию): повторно ничего не проверяем, только читаем, чем кончилось.
 * `query` — параметры адреса, `fragment` — часть после `#` (без самого `#`).
 * null — признаков ответа GoTrue нет (страницу открыли руками).
 */
export function redirectOutcome(query: URLSearchParams, fragment: URLSearchParams): EmailChangeOutcome | null {
  const pick = (k: string) => fragment.get(k) ?? query.get(k);
  const error = pick("error");
  if (error) {
    const code = pick("error_code") ?? "";
    const description = pick("error_description") ?? "";
    if (TAKEN.test(`${code} ${description}`)) return "taken";
    // Единственная серверная ошибка подтверждения, которую мы видели, — занятый адрес
    // (GoTrue прячет 23505 за «Error confirm email»). Остальное — «запроси заново».
    if (/error confirm(ing)? email/i.test(description)) return "taken";
    return "invalid";
  }
  if (pick("message")) return "confirmOther";
  if (query.get("code") || pick("access_token")) return "changed";
  return null;
}
