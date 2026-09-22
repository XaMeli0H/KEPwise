"use client";

import { useState, useTransition } from "react";
import { errorCode } from "@/lib/i18n/action-errors";
import { setInspectionInterval } from "@/lib/actions/organization";
import { Button } from "@/components/ui/button";
import { useI18n } from "@/lib/i18n/context";

export function InspectionIntervalForm({ value }: { value: number }) {
  const { t, tError } = useI18n();
  const [months, setMonths] = useState(String(value));
  const [pending, start] = useTransition();
  const [saved, setSaved] = useState(false);
  const [error, setError] = useState<string | null>(null);

  return (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          // Отказ подписки (read-only) раньше выбрасывался наверх и заменял всю
          // страницу английским экраном ошибки. Причина одна и понятная —
          // показываем её словами.
          try {
            await setInspectionInterval(Number(months) || 1);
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
      <input
        type="number"
        min={1}
        max={36}
        value={months}
        onChange={(e) => setMonths(e.target.value)}
        className="min-h-11 w-24 rounded-xl border border-border bg-card px-3 text-sm"
      />
      {/* Кнопка спокойная, пока менять нечего: на экране настроек таких форм три
          подряд, и три ярко-синие кнопки в столбец выглядели стеной. Как только
          значение изменили — она становится обычной синей. */}
      <Button
        type="submit"
        variant={months === String(value) ? "secondary" : "primary"}
        disabled={pending || months === String(value)}
        className="shrink-0"
      >
        {t("save")}
      </Button>
      {saved && <span className="text-sm text-success">✓</span>}
    </form>
  );
}
