"use client";

import { useEffect, useState, useTransition } from "react";
import { setInitialPassword, establishInviteSession } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

export function SetPasswordForm() {
  const { t, tError } = useI18n();
  const [ready, setReady] = useState(false);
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
      if (accessToken || tokenHash) {
        await establishInviteSession({ accessToken, refreshToken, tokenHash, type });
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
