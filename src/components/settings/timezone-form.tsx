"use client";

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setOrgTimezone } from "@/lib/actions/organization";
import { europeTimezoneOptions } from "@/lib/i18n/datetime";
import { Button } from "@/components/ui/button";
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
      className="flex flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center"
    >
      {error && <p className="w-full text-sm text-danger">{error}</p>}
      <select
        value={tz}
        onChange={(e) => setTz(e.target.value)}
        className="min-h-11 w-full min-w-0 rounded-xl border border-border bg-card px-3 text-sm sm:flex-1"
      >
        {options.map((z) => (
          <option key={z.value} value={z.value}>
            {z.label}
          </option>
        ))}
      </select>
      {/* Кнопка спокойная, пока менять нечего: на экране настроек таких форм три
          подряд, и три ярко-синие кнопки в столбец выглядели стеной. Как только
          значение изменили — она становится обычной синей. */}
      <Button
        type="submit"
        variant={tz === value ? "secondary" : "primary"}
        disabled={pending || tz === value}
        className="w-full sm:w-auto sm:shrink-0"
      >
        {t("save")}
      </Button>
      {saved && <span className="text-sm text-success">✓</span>}
    </form>
  );
}
