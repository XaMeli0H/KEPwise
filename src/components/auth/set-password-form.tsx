"use client";

// Ссылка-приглашение → сессия → свой пароль.
//
// M5 (прогон 27.09): раньше результат установки сессии не проверялся. По
// устаревшей ссылке человек видел форму, жал «Сохранить» и получал непонятный
// отказ, а если в браузере уже был вошедший ДРУГОЙ человек — форма ставила
// пароль ему. Теперь отказ ссылки — экран «ссылка устарела» (как у сброса
// пароля, reset-password-flow.tsx), а над формой написано, чей это аккаунт.
// Сервер сам не даст задать пароль без старого не по свежей ссылке.

import { useEffect, useState, useTransition } from "react";
import { setInitialPassword, establishInviteSession, linkSessionStatus } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

type Step = { kind: "loading" } | { kind: "invalid" } | { kind: "password"; email: string | null };

export function SetPasswordForm() {
  const { t, tf, tError } = useI18n();
  const [step, setStep] = useState<Step>({ kind: "loading" });
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  // Токен из ссылки приходит в URL (хэш / token_hash). Читаем на клиенте и отдаём
  // СЕРВЕРНОМУ действию — оно ставит сессию теми же куками, что и обычный вход (без мигания).
  useEffect(() => {
    (async () => {
      const url = new URL(window.location.href);
      const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
      const accessToken = hash.get("access_token") ?? undefined;
      const refreshToken = hash.get("refresh_token") ?? undefined;
      const tokenHash = url.searchParams.get("token_hash") ?? undefined;
      const type = url.searchParams.get("type") ?? undefined;
      // Ошибку GoTrue кладёт в хэш (`#error=access_denied&error_code=otp_expired`).
      const linkError = hash.get("error") ?? url.searchParams.get("error");

      let res: { ok: boolean; email?: string };
      try {
        if (accessToken || tokenHash) {
          res = await establishInviteSession({ accessToken, refreshToken, tokenHash, type });
        } else if (linkError) {
          res = { ok: false };
        } else {
          // Страницу перезагрузили после обмена токена: годится только свежая
          // сессия из письма, а не любой вошедший в этом браузере.
          res = await linkSessionStatus();
        }
      } catch {
        res = { ok: false };
      }
      window.history.replaceState(null, "", window.location.pathname);
      setStep(res.ok ? { kind: "password", email: res.email ?? null } : { kind: "invalid" });
    })();
  }, []);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  if (step.kind === "loading") return <p className="text-sm text-muted-foreground">…</p>;

  if (step.kind === "invalid") {
    return (
      <div className="space-y-3">
        <p role="alert" className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {t("inviteLinkInvalid")}
        </p>
        <a
          href="/login"
          className="block min-h-11 w-full rounded-full bg-accent px-3 py-3 text-center text-sm font-medium text-accent-foreground"
        >
          {t("login")}
        </a>
      </div>
    );
  }

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (pw1.length < 6) return setError(t("passwordTooShort"));
        if (pw1 !== pw2) return setError(t("passwordsMismatch"));
        setError("");
        start(async () => {
          const res = await setInitialPassword(pw1);
          if (!res.ok) return setError(tError(res.error));
          // Полная перезагрузка — сервер берёт свежие куки сессии, без «мигания».
          window.location.assign("/fleet");
        });
      }}
      className="space-y-3"
    >
      {step.email && (
        <p className="break-all text-sm text-muted-foreground">{tf("inviteSetPasswordFor", { email: step.email })}</p>
      )}
      <input type="password" className={field} placeholder={t("newPassword")} value={pw1} onChange={(e) => setPw1(e.target.value)} autoComplete="new-password" minLength={6} required />
      <input type="password" className={field} placeholder={t("repeatPassword")} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" minLength={6} required />
      {error && <p className="text-xs text-danger">{error}</p>}
      <button type="submit" disabled={pending} className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50">
        {t("save")}
      </button>
    </form>
  );
}
