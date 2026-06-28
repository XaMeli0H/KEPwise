"use client";

import { useState } from "react";
import { useI18n } from "@/lib/i18n/context";

// Показывает логин и сгенерированный пароль нового аккаунта с кнопками «Копировать».
export function CredentialsBox({ email, password }: { email: string; password: string }) {
  const { t } = useI18n();
  const [copied, setCopied] = useState<string | null>(null);

  async function copy(value: string, key: string) {
    try {
      await navigator.clipboard.writeText(value);
    } catch {
      /* буфер недоступен — пользователь скопирует вручную */
    }
    setCopied(key);
    setTimeout(() => setCopied(null), 2000);
  }

  const row = (label: string, value: string, key: string) => (
    <div className="flex items-center gap-2">
      <span className="w-16 shrink-0 text-xs text-muted-foreground">{label}</span>
      <input
        readOnly
        value={value}
        onFocus={(e) => e.target.select()}
        className="min-h-9 flex-1 rounded-lg border border-border bg-card px-2 text-xs font-mono"
      />
      <button
        type="button"
        onClick={() => copy(value, key)}
        className="min-h-9 shrink-0 rounded-lg bg-accent px-3 text-xs font-medium text-accent-foreground"
      >
        {copied === key ? t("copiedLink") : t("copyLink")}
      </button>
    </div>
  );

  return (
    <div className="space-y-2 rounded-xl border border-accent/40 bg-accent/5 p-3">
      <p className="text-xs font-medium text-foreground">{t("credentialsReady")}</p>
      {row(t("accountEmail"), email, "email")}
      {row(t("accountPassword"), password, "password")}
    </div>
  );
}
