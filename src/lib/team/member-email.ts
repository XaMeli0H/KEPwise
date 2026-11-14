// src/lib/team/member-email.ts — кому админ фирмы может сменить почту входа.
//
// Решение владельца 13.11.2026 (проверка безопасности 12.11, docs/OPEN.md, строка 60):
// админ меняет почту входа только тому, кто ещё НИ РАЗУ не входил, — это исправление
// опечатки в приглашении. Кто уже входил, меняет почту сам в «Профиле», с подтверждением
// по ссылке на новый адрес. До этого админ мог мгновенно записать на любой аккаунт фирмы
// любой адрес — в том числе чужой, и «Не помнишь пароль?» отдал бы аккаунт ему.
//
// ЧИСТАЯ логика, без I/O: что сделать с аккаунтом, решается по трём его полям из Auth.

/** То, что нужно знать об аккаунте (поля `auth.users`, как их отдаёт admin API). */
export type MemberAccountState = {
  email?: string | null;
  /** Последний вход. null — человек не входил ни разу (в том числе по ссылке приглашения). */
  last_sign_in_at?: string | null;
  /** Приглашение принято или адрес подтверждён. null — письмо-приглашение ещё не открыто. */
  confirmed_at?: string | null;
};

export type MemberEmailPlan =
  /** Адрес тот же — ничего не делаем. */
  | { kind: "same" }
  /** Человек уже входил — почту меняет сам. */
  | { kind: "refuse" }
  /** Приглашение не принято: меняем адрес и шлём приглашение на новый. */
  | { kind: "reinvite"; email: string }
  /** Аккаунт заведён с паролем и ни разу не использован: меняем адрес сразу. */
  | { kind: "direct"; email: string };

/** Ни одного входа: только такому аккаунту почту входа меняет админ фирмы. */
export function neverSignedIn(account: Pick<MemberAccountState, "last_sign_in_at">): boolean {
  return !account.last_sign_in_at;
}

/**
 * `support` — действие делает платформа в сессии поддержки. Решение владельца касалось
 * админа ФИРМЫ; поддержка могла сменить адрес и раньше, и это единственный путь спасения,
 * когда уже входивший человек (например владелец фирмы) потерял и почту, и пароль.
 */
export function memberEmailPlan(
  account: MemberAccountState,
  newEmail: string,
  opts: { support?: boolean } = {},
): MemberEmailPlan {
  const email = newEmail.trim();
  if (email.toLowerCase() === (account.email ?? "").trim().toLowerCase()) return { kind: "same" };
  if (!neverSignedIn(account)) return opts.support ? { kind: "direct", email } : { kind: "refuse" };
  return account.confirmed_at ? { kind: "direct", email } : { kind: "reinvite", email };
}

/**
 * Что показать на месте почты в «Команде и правах»:
 * "editable" — поле; "self" — адрес и строка «меняет сам»; "unknown" — Auth не ответил:
 * только адрес, если он есть, и никаких утверждений о том, входил ли человек.
 */
export type MemberEmailState = "editable" | "self" | "unknown";

export function memberEmailState(signedIn: boolean | undefined, viewerIsSupport: boolean): MemberEmailState {
  if (signedIn === undefined) return "unknown";
  if (viewerIsSupport) return "editable";
  return signedIn ? "self" : "editable";
}
