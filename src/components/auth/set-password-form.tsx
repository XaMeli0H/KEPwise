"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { setInitialPassword } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

export function SetPasswordForm() {
  const { t } = useI18n();
  const router = useRouter();
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pending, start] = useTransition();
  const [error, setError] = useState("");

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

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
        });
      }}
      className="space-y-3"
    >
      <input
        type="password"
        className={field}
        placeholder={t("newPassword")}
        value={pw1}
        onChange={(e) => setPw1(e.target.value)}
        autoComplete="new-password"
        minLength={6}
        required
      />
      <input
        type="password"
        className={field}
        placeholder={t("repeatPassword")}
        value={pw2}
        onChange={(e) => setPw2(e.target.value)}
        autoComplete="new-password"
        minLength={6}
        required
      />
      {error && <p className="text-xs text-danger">{error}</p>}
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 w-full rounded-xl bg-accent px-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
    </form>
  );
}
