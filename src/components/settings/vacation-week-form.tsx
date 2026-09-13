"use client";

// Какие дни списываются из отпуска (134): пн–пт или пн–сб. Настройка
// компании; по образцу TimezoneForm — отказ подписки показываем словами.
import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setOrgVacationWeek } from "@/lib/actions/organization";
import { useI18n } from "@/lib/i18n/context";
import type { VacationWeek } from "@/lib/scheduling/vacation";

export function VacationWeekForm({ value }: { value: VacationWeek }) {
  const { t, tError } = useI18n();
  const [week, setWeek] = useState<VacationWeek>(value);
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          try {
            await setOrgVacationWeek(week);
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
      <select
        value={week}
        onChange={(e) => setWeek(e.target.value as VacationWeek)}
        aria-label={t("vacationWeek")}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm"
      >
        <option value="mon_fri">{t("vacationWeekMonFri")}</option>
        <option value="mon_sat">{t("vacationWeekMonSat")}</option>
      </select>
      <button
        type="submit"
        disabled={pending || week === value}
        className="min-h-11 shrink-0 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {t("save")}
      </button>
      {saved && <span className="text-sm text-success">✓</span>}
    </form>
  );
}
