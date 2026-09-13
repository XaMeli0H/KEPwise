"use client";

// Название компании (13.09): до сих пор его менял только провайдер — а оно
// стоит в актах передачи, отчётах и письмах. Только в головной организации:
// имя депо правится на странице депо.
import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setOrgName } from "@/lib/actions/organization";
import { useI18n } from "@/lib/i18n/context";

export function OrgNameForm({ value }: { value: string }) {
  const { t, tError } = useI18n();
  const [name, setName] = useState(value);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          try {
            await setOrgName(name);
            setError(null);
            setSaved(true);
            setTimeout(() => setSaved(false), 1500);
          } catch (err) {
            setError(tError(errorCode(err)));
          }
        });
      }}
      className="flex flex-wrap items-center gap-2"
    >
      {error && <p className="w-full text-sm text-danger">{error}</p>}
      <input
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={120}
        required
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm"
      />
      <button
        type="submit"
        disabled={pending || !name.trim() || name.trim() === value}
        className="min-h-11 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {saved && <span className="text-sm text-success">✓</span>}
      <p className="w-full text-xs text-muted-foreground">{t("orgNameHint")}</p>
    </form>
  );
}
