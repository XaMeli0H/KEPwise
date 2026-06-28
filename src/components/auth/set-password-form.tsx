"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { setInitialPassword } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

export function SetPasswordForm() {
  const { t } = useI18n();
  const router = useRouter();
  const [ready, setReady] = useState(false);
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  // Подхватываем сессию из ссылки письма (implicit-хэш / code / token_hash) на клиенте —
  // только так работает стандартный шаблон Supabase (без custom SMTP).
  useEffect(() => {
    const supabase = createClient();
    (async () => {
      try {
        const url = new URL(window.location.href);
        const hash = new URLSearchParams(url.hash.replace(/^#/, ""));
        const at = hash.get("access_token");
        const rt = hash.get("refresh_token");
        const code = url.searchParams.get("code");
        const th = url.searchParams.get("token_hash");
        const type = url.searchParams.get("type");
        if (at && rt) {
          await supabase.auth.setSession({ access_token: at, refresh_token: rt });
        } else if (code) {
          await supabase.auth.exchangeCodeForSession(code);
        } else if (th && type) {
          await supabase.auth.verifyOtp({
            token_hash: th,
            type: type as "invite" | "recovery" | "email" | "signup",
          });
        }
      } catch {
        // нет токена в ссылке — возможно сессия уже есть
      }
      window.history.replaceState(null, "", window.location.pathname);
      setReady(true);
    })();
  }, []);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  if (!ready) return <p className="text-sm text-muted-foreground">…</p>;

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        if (pw1.length < 6) return setError(t("passwordTooShort"));
        if (pw1 !== pw2) return setError(t("passwordsMismatch"));
        setError("");
        start(async () => {
          const res = await setInitialPassword(pw1);
          if (!res.ok) return setError(t(res.error ?? "error"));
          router.push("/fleet");
          router.refresh();
        });
      }}
      className="space-y-3"
    >
      <input type="password" className={field} placeholder={t("newPassword")} value={pw1} onChange={(e) => setPw1(e.target.value)} autoComplete="new-password" minLength={6} required />
      <input type="password" className={field} placeholder={t("repeatPassword")} value={pw2} onChange={(e) => setPw2(e.target.value)} autoComplete="new-password" minLength={6} required />
      {error && <p className="text-xs text-danger">{error}</p>}
      <button type="submit" disabled={pending} className="min-h-11 w-full rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50">
        {t("save")}
      </button>
    </form>
  );
}
