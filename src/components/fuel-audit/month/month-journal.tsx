// «Журнал месяца» (спек 2026-10-11, § 3.3 и § 4.3): события месяца — кто и когда закрыл,
// открыл снова, вывел машину из аудита, принял расхождение. Только чтение: журнал не
// правится, ошибку исправляют обратным событием, и оно тоже здесь.
//
// Системная причина «открыт снова» собирается из кода и чисел события на языке читателя
// (`reopenReasonText`) — текста в базе нет. Два одинаковых системных события подряд
// показываются одним: два пересчёта, сработавшие друг за другом, — это одна новость.
// Слова строк и схлопывание живут в month-text.ts: их же печатает PDF итога месяца.
//
// Журнал живёт 10 лет, а люди уходят: у события, автор которого в команде больше не
// значится, подпись — имя, записанное базой в само событие (`eventActorName`), и только
// когда нет и его — «бывший сотрудник», а не пустое место и не идентификатор.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { collapseSystemRepeats, isSystemEvent, journalEventText } from "@/lib/fuel-audit/month-text";
import { eventActorName } from "@/lib/fuel-audit/month";
import type { FuelAuditMonthEvent } from "@/types/database";

export { collapseSystemRepeats, isSystemEvent };

export function MonthJournal({
  events,
  names,
  plates,
  locale,
  tz,
}: {
  events: readonly FuelAuditMonthEvent[];
  /** Имена авторов из команды компании; ушедших подписывает имя из самого события. */
  names: Map<string, string>;
  /** Нынешние номера машин — на случай события без номера в `details`. */
  plates: Map<string, string>;
  locale: Locale;
  tz: string;
}) {
  // Новые сверху: открывают журнал, чтобы понять, что случилось последним.
  const rows = collapseSystemRepeats(events).reverse();

  return (
    <details className="rounded-2xl bg-card shadow-sm">
      <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-sm font-semibold [&::-webkit-details-marker]:hidden">
        <span>{t(locale, "fuelJournalTitle")}</span>
        <span className="text-xs font-normal tabular-nums text-muted-foreground">{rows.length}</span>
      </summary>
      <div className="border-t border-border px-4 py-3">
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t(locale, "fuelJournalEmpty")}</p>
        ) : (
          <ul className="space-y-3">
            {rows.map((e) => {
              const line = journalEventText(locale, e, plates);
              const who = isSystemEvent(e)
                ? t(locale, "fuelJournalSystem")
                : (eventActorName(e, names) ?? t(locale, "fuelFormerEmployee"));
              return (
                <li key={e.id} className="text-sm leading-snug">
                  <p className="font-medium">{line.title}</p>
                  {line.extra && <p className="whitespace-pre-line break-words text-xs">{line.extra}</p>}
                  <p className="text-[11px] tabular-nums text-muted-foreground">
                    {tFormat(locale, "fuelVerdictSigned", { who, date: formatDateTime(e.created_at, tz, locale) })}
                  </p>
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </details>
  );
}
