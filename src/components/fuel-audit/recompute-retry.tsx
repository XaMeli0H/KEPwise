"use client";

// Предупреждение «привязка и суммы пересчитаны не полностью» с кнопкой «Повторить».
//
// Действие человека (цена, привязка, загрузка файла) уже записано, а пересчёт после него
// прошёл не до конца: числа на экране могут отставать. Раньше строка только сообщала об
// этом — и человеку нечем было догнать пересчёт: кнопки «Пересчитать» в разделе нет. Здесь
// он повторяет пересчёт сам (`recomputeAuditNow`: привязка и нетто, затем находки незакрытых
// месяцев). Один компонент на все места, где предупреждение показывается.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { recomputeAuditNow } from "@/lib/actions/fuel-audit";
import { Button } from "@/components/ui/button";
import { AppIcon } from "@/components/ui/app-icon";

export function RecomputeRetry({ className = "text-sm" }: { className?: string }) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [done, setDone] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const retry = () =>
    run(async () => {
      setError(null);
      try {
        const r = await recomputeAuditNow();
        // Часть строк снова не записалась — предупреждение и кнопка остаются.
        if (!r.ok) setError(t("fuelRecomputeRetryFailed"));
        else setDone(true);
        router.refresh();
      } catch (e) {
        // Отказ гарда (право отозвали, подписка только для чтения) — причина словами.
        setError(tError(errorCode(e)));
      }
    });

  if (done) {
    return (
      <p role="status" className={`${className} text-success`}>
        <AppIcon name="ok" className="mr-1 inline size-3.5 -translate-y-px" />
        {t("fuelRecomputeRetried")}
      </p>
    );
  }
  return (
    <div role="status" className={`${className} space-y-1`}>
      <p className="text-warning">
        <AppIcon name="warn" className="mr-1 inline size-3.5 -translate-y-px" />
        {t("fuelRecomputePartial")}
      </p>
      <Button type="button" variant="secondary" onClick={retry} loading={pending} disabled={pending} className="min-h-9 px-3 py-1 text-xs">
        {t("fuelRecomputeRetry")}
      </Button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
