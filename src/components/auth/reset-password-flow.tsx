"use client";

// Финал сброса пароля: ссылка из письма → сессия (recovery) → [код 2FA, если
// включена] → новый пароль. Токен — как у приглашений (SetPasswordForm):
// читаем из URL и отдаём серверному действию, куки те же, что при логине.
// Шаг 2FA не декоративен: с aal1 Supabase отклонит updateUser({password}).

import { useEffect, useState, useTransition } from "react";
import { establishInviteSession, linkSessionStatus, setInitialPassword } from "@/lib/actions/auth";
import { createClient } from "@/lib/supabase/client";
import { TwoFactorChallenge } from "@/components/auth/two-factor";
import { useI18n } from "@/lib/i18n/context";

type Step = "loading" | "invalid" | "twofa" | "password";

export function ResetPasswordFlow() {
  const { t, tError } = useI18n();
  const [step, setStep] = useState<Step>("loading");
  const [factorId, setFactorId] = useState<string | null>(null);
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  useEffect(() => {
    (async () => {
      const url = new URL(window.location.href);
      const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
      const accessToken = hash.get("access_token") ?? undefined;
      const refreshToken = hash.get("refresh_token") ?? undefined;
      const tokenHash = url.searchParams.get("token_hash") ?? undefined;
      const type = url.searchParams.get("type") ?? "recovery";
      const supabase = createClient();

      let ok = false;
      if (accessToken || tokenHash) {
        const res = await establishInviteSession({ accessToken, refreshToken, tokenHash, type });
        ok = res.ok;
      } else {
        // Страницу перезагрузили после обмена токена: годится только свежая
        // сессия из письма — сервер (setInitialPassword) иную всё равно отклонит.
        ok = (await linkSessionStatus()).ok;
      }
      window.history.replaceState(null, "", window.location.pathname);
      if (!ok) {
        setStep("invalid");
        return;
      }

      const [{ data: aal }, { data: factors }] = await Promise.all([
        supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
        supabase.auth.mfa.listFactors(),
      ]);
      const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");
      if (verifiedTotp && aal?.currentLevel !== "aal2") {
        setFactorId(verifiedTotp.id);
        setStep("twofa");
      } else {
        setStep("password");
      }
    })();
  }, []);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  if (step === "loading") return <p className="text-sm text-muted-foreground">…</p>;

  if (step === "invalid") {
    return (
      <div className="space-y-3">
        <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/40 dark:text-red-300">
          {t("resetLinkInvalid")}
        </p>
        <a
          href="/login/forgot"
          className="block min-h-11 w-full rounded-full bg-accent px-3 py-3 text-center text-sm font-medium text-accent-foreground"
        >
          {t("resetRequestAgain")}
        </a>
      </div>
    );
  }

  if (step === "twofa" && factorId) {
    return <TwoFactorChallenge factorId={factorId} onSuccess={() => setStep("password")} />;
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
      <input type="password" className={field} placeholder={t("newPassword")} value={pw1} onChange={(e) => setPw1(e.target.value)} autoComplete="new-password" minLength={6} required />
      <input type="password" className={field} placeholder={t("repeatPassword")} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" minLength={6} required />
      {error && <p className="text-xs text-danger">{error}</p>}
      <button type="submit" disabled={pending} className="min-h-11 w-full rounded-full bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50">
        {t("save")}
      </button>
    </form>
  );
}
