"use client";

import { useState, useTransition } from "react";
import { useI18n } from "@/lib/i18n/context";
import { reportActionError } from "@/lib/i18n/action-errors";

// Аккуратное поле смены логина/пароля: подпись + инпут + Сохранить + ✓/ошибка.
export function CredentialField({
  label,
  type,
  initial = "",
  placeholder,
  action,
}: {
  label: string;
  type: "email" | "password";
  initial?: string;
  placeholder?: string;
  action: (value: string) => Promise<{ ok: boolean; error?: string }>;
}) {
  const { t } = useI18n();
  const [val, setVal] = useState(initial);
  const [pending, start] = useTransition();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);

  return (
    <div>
      <label className="text-xs text-muted-foreground">{label}</label>
      <div className="flex items-center gap-2">
        <input
          type={type}
          value={val}
          onChange={(e) => {
            setVal(e.target.value);
            setMsg(null);
          }}
          placeholder={placeholder}
          className="min-h-10 flex-1 rounded-lg border border-border bg-card px-2 text-sm"
        />
        <button
          type="button"
          disabled={pending || !val.trim()}
          onClick={() =>
            start(async () => {
              const r = await action(val);
              setMsg({ ok: r.ok, text: r.ok ? "✓" : t(reportActionError(r.error)) });
              if (r.ok && type === "password") setVal("");
            })
          }
          className="min-h-10 shrink-0 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground disabled:opacity-50"
        >
          {t("save")}
        </button>
      </div>
      {msg && <p className={`mt-0.5 text-xs ${msg.ok ? "text-success" : "text-danger"}`}>{msg.text}</p>}
    </div>
  );
}
