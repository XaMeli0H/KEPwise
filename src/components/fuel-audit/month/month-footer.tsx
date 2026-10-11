"use client";

// Низ экрана месяца (спек 2026-10-11, § 3.8 и § 4.3): «Закрыть месяц» и «Открыть снова».
//
// «Закрыть» — отметка «кто и когда», замка на данные нет. Кнопка активна, только когда
// осталось 0 и счёт не ждут; иначе она серая и рядом написано почему. Сервер перед закрытием
// сам пересчитывает находки и может отказать (появилась новая) — тогда отказ показан словами,
// а страница перечитана: человек видит, что именно осталось.
//
// Где действие недоступно человеку вовсе (только чтение, подписка, «Все локации», месяц до
// начала аудита), кнопок нет — стоит строка с причиной. Кнопка, которая откажет, хуже её
// отсутствия.
import { useState } from "react";
import { useRouter } from "next/navigation";
import { useGuardedSubmit } from "@/lib/hooks/use-guarded-submit";
import { useI18n } from "@/lib/i18n/context";
import { errorCode } from "@/lib/i18n/action-errors";
import { closeMonth, reopenMonth } from "@/lib/actions/fuel-month";
import { Button } from "@/components/ui/button";
import { ReasonAction } from "./reason-dialog";

export function MonthFooter({
  month,
  showClose,
  closable,
  closeHint,
  showReopen,
  reopenHint,
  note,
}: {
  month: string;
  /** Показывать ли «Закрыть месяц» (право записи, месяц можно закрывать и он не закрыт). */
  showClose: boolean;
  /** Осталось 0 и счёт не ждут. */
  closable: boolean;
  /** Подпись под кнопкой: «осталось 7», «ждёт счёт», «когда останется 0». */
  closeHint: string | null;
  /** Месяц закрыт по журналу — его можно открыть снова, с причиной. */
  showReopen: boolean;
  reopenHint: string;
  /** Почему кнопок нет; null — кнопки есть. */
  note: string | null;
}) {
  const { t, tError } = useI18n();
  const router = useRouter();
  const [pending, run] = useGuardedSubmit();
  const [error, setError] = useState<string | null>(null);

  const close = () =>
    run(async () => {
      setError(null);
      try {
        const r = await closeMonth(month);
        if (!r.ok) setError(tError(r.error));
      } catch (e) {
        setError(tError(errorCode(e)));
      }
      router.refresh();
    });

  if (!showClose && !showReopen && !note) return null;

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      {showClose && (
        <>
          <Button type="button" onClick={close} loading={pending} disabled={pending || !closable} className="w-full sm:w-auto">
            {t("fuelMonthClose")}
          </Button>
          {closeHint && <p className="text-xs leading-snug tabular-nums text-muted-foreground">{closeHint}</p>}
        </>
      )}
      {error && (
        <p role="alert" className="text-xs text-danger">
          {error}
        </p>
      )}
      {showReopen && (
        <div className="flex flex-wrap items-start gap-2">
          <ReasonAction
            label={t("fuelMonthReopen")}
            hint={reopenHint}
            variant="secondary"
            className="px-4 text-sm"
            action={reopenMonth.bind(null, month)}
          />
        </div>
      )}
      {note && <p className="text-sm leading-snug text-muted-foreground">{note}</p>}
    </section>
  );
}
