"use client";

import { useState, useTransition } from "react";
import { setOrgTimezone } from "@/lib/actions/organization";
import { europeTimezoneOptions } from "@/lib/i18n/datetime";
import { useI18n } from "@/lib/i18n/context";

export function TimezoneForm({ value }: { value: string }) {
  const { t, locale } = useI18n();
  const [tz, setTz] = useState(value);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const options = europeTimezoneOptions(new Date(), locale);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          await setOrgTimezone(tz);
          setSaved(true);
          setTimeout(() => setSaved(false), 1500);
        });
      }}
      className="flex items-center gap-2"
    >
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
