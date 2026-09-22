"use client";

// Какие дни списываются из отпуска (134): пн–пт или пн–сб. Настройка
// компании; по образцу TimezoneForm — отказ подписки показываем словами.
import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setOrgVacationWeek } from "@/lib/actions/organization";
import { Button } from "@/components/ui/button";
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
      className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
    >
      {error && <p className="w-full text-sm text-danger">{error}</p>}
      <select
        value={week}
        onChange={(e) => setWeek(e.target.value as VacationWeek)}
        aria-label={t("vacationWeek")}
        className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 text-sm sm:flex-1"
      >
        <option value="mon_fri">{t("vacationWeekMonFri")}</option>
        <option value="mon_sat">{t("vacationWeekMonSat")}</option>
      </select>
      {/* Кнопка спокойная, пока менять нечего: на экране настроек таких форм три
          подряд, и три ярко-синие кнопки в столбец выглядели стеной. Как только
          значение изменили — она становится обычной синей. */}
      <Button
        type="submit"
        variant={week === value ? "secondary" : "primary"}
        disabled={pending || week === value}
        className="w-full sm:w-auto sm:shrink-0"
      >
        {t("save")}
      </Button>
      {saved && <span className="text-sm text-success">✓</span>}
    </form>
  );
}
