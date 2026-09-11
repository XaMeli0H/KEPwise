"use client";

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setOrgTimezone } from "@/lib/actions/organization";
import { europeTimezoneOptions } from "@/lib/i18n/datetime";
import { useI18n } from "@/lib/i18n/context";

export function TimezoneForm({ value }: { value: string }) {
  const { t, locale } = useI18n();
  const { tError } = useI18n();
  const [tz, setTz] = useState(value);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const options = europeTimezoneOptions(new Date(), locale);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          // Отказ подписки (read-only) раньше выбрасывался наверх и заменял всю
          // страницу английским экраном ошибки. Причина одна и понятная —
          // показываем её словами.
          try {
            await setOrgTimezone(tz);
            setError(null);
            setSaved(true);
            setTimeout(() => setSaved(false), 1500);
          } catch (e) {
            setError(tError(errorCode(e)));
          }
        });
      }}
      className="flex flex-wrap items-center gap-2"
    >
      {error && <p className="w-full text-sm text-danger">{error}</p>}
      <select
        value={tz}
        onChange={(e) => setTz(e.target.value)}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm"
      >
        {options.map((z) => (
          <option key={z.value} value={z.value}>
            {z.label}
          </option>
        ))}
      </select>
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {saved && <span className="text-sm text-success">✓</span>}
    </form>
  );
}
