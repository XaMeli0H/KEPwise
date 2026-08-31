"use client";

import { AppIcon } from "@/components/ui/app-icon";
import { useState, useTransition } from "react";
import { changeOwnPassword } from "@/lib/actions/auth";
import { useI18n } from "@/lib/i18n/context";

// Смена своего пароля: кнопка → текущий пароль + новый дважды (стандартный шаблон).
export function ChangePasswordForm() {
  const { t, tError } = useI18n();
  const [open, setOpen] = useState(false);
  const [oldPw, setOldPw] = useState("");
  const [pw1, setPw1] = useState("");
  const [pw2, setPw2] = useState("");
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="rounded-xl border border-border px-3 py-2 text-sm font-medium"
      >
        <AppIcon name="key" className="inline size-4 -translate-y-px" /> {t("changePassword")}
        {msg?.ok ? <span className="ml-1 text-success">✓</span> : null}
      </button>
    );
  }

  function submit(e: React.FormEvent) {
    e.preventDefault();
    if (pw1.length < 6) {
      setMsg({ ok: false, text: t("passwordTooShort") });
      return;
    }
    if (pw1 !== pw2) {
      setMsg({ ok: false, text: t("passwordsMismatch") });
      return;
    }
    setMsg(null);
    start(async () => {
      const res = await changeOwnPassword(oldPw, pw1);
      if (!res.ok) {
        setMsg({ ok: false, text: tError(res.error) });
        return;
      }
      setOldPw("");
      setPw1("");
      setPw2("");
      setOpen(false);
      setMsg({ ok: true, text: "✓" });
    });
  }

  return (
    <form onSubmit={submit} className="space-y-2">
      <input
        type="password"
        className={field}
        placeholder={t("currentPassword")}
        value={oldPw}
        onChange={(e) => setOldPw(e.target.value)}
        autoComplete="current-password"
        required
      />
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
      {msg && !msg.ok && <p className="text-xs text-danger">{msg.text}</p>}
      <div className="flex gap-2">
        <button
          type="button"
          onClick={() => {
            setOpen(false);
            setMsg(null);
          }}
          className="flex-1 rounded-xl border border-border px-3 py-2 text-sm"
        >
          {t("cancel")}
        </button>
        <button
          type="submit"
          disabled={pending}
          className="flex-1 rounded-full bg-accent px-3 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("save")}
        </button>
      </div>
    </form>
  );
}
