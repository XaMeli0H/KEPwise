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
import { useI18n } from "@/lib/i18n/context";
import { reopenMonth } from "@/lib/actions/fuel-month";
import { ReasonAction } from "./reason-dialog";
import { SummaryNoteAction } from "./summary-note-action";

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
  const { t } = useI18n();
  if (!showClose && !showReopen && !note) return null;

  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      {showClose && (
        <>
          <SummaryNoteAction mode="close" month={month} disabled={!closable} label={t("fuelMonthClose")} submitLabel={t("fuelMonthClose")} />
          {closeHint && <p className="text-xs leading-snug tabular-nums text-muted-foreground">{closeHint}</p>}
        </>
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
