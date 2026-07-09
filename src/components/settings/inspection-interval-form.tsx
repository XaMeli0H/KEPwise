"use client";

import { useState, useTransition } from "react";
import { setInspectionInterval } from "@/lib/actions/organization";
import { useI18n } from "@/lib/i18n/context";

export function InspectionIntervalForm({ value }: { value: number }) {
  const { t } = useI18n();
  const [months, setMonths] = useState(String(value));
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          await setInspectionInterval(Number(months) || 1);
          setSaved(true);
          setTimeout(() => setSaved(false), 1500);
        });
      }}
      className="flex items-center gap-2"
    >
      <input
        type="number"
        min={1}
        max={36}
        value={months}
        onChange={(e) => setMonths(e.target.value)}
        className="min-h-11 w-24 rounded-xl border border-border bg-card px-3 text-sm"
      />
      <button
        type="submit"
        disabled={pending}
        className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {saved && <span className="text-sm text-success">✓</span>}
    </form>
  );
}
