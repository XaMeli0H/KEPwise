"use client";

import { useState, useTransition } from "react";
import { changeOwnPassword } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

export function ChangePasswordForm() {
  const { t } = useI18n();
  const [pw, setPw] = useState("");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setMsg(null);
        start(async () => {
          const res = await changeOwnPassword(pw);
          if (!res.ok) {
            setMsg({ ok: false, text: t(res.error ?? "error") });
            return;
          }
          setPw("");
          setMsg({ ok: true, text: t("passwordChanged") });
        });
      }}
      className="flex items-center gap-2"
    >
      <input
        type="password"
        value={pw}
        onChange={(e) => setPw(e.target.value)}
        placeholder={t("accountPassword")}
        minLength={6}
        required
        className="min-h-11 flex-1 rounded-xl border border-border bg-card px-3 text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {msg && <span className={`text-sm ${msg.ok ? "text-success" : "text-danger"}`}>{msg.ok ? "✓" : msg.text}</span>}
    </form>
  );
}
