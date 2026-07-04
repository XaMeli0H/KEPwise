"use client";

// Email бюро для автоматических отчётов о повреждениях (осмотры и ремонты).

import { useState, useTransition } from "react";
import { setDamageReportEmail } from "@/lib/actions/organization";
import { useI18n } from "@/lib/i18n/context";

export function DamageReportEmailForm({ value }: { value: string | null }) {
  const { t } = useI18n();
  const [email, setEmail] = useState(value ?? "");
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState(false);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        setError(false);
        start(async () => {
          try {
            await setDamageReportEmail(email);
            setSaved(true);
            setTimeout(() => setSaved(false), 1500);
          } catch {
            setError(true);
          }
        });
      }}
      className="flex items-center gap-2"
    >
      <input
        type="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        placeholder="office@example.com"
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 shrink-0 rounded-xl bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {saved && <span className="text-sm text-success">✓</span>}
      {error && <span className="text-sm text-danger">✕</span>}
    </form>
  );
}
