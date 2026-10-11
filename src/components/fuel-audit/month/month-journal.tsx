// «Журнал месяца» (спек 2026-10-11, § 3.3 и § 4.3): события месяца — кто и когда закрыл,
// открыл снова, вывел машину из аудита, принял расхождение. Только чтение: журнал не
// правится, ошибку исправляют обратным событием, и оно тоже здесь.
//
// Системная причина «открыт снова» собирается из кода и чисел события на языке читателя
// (`reopenReasonText`) — текста в базе нет. Два одинаковых системных события подряд
// показываются одним: два пересчёта, сработавшие друг за другом, — это одна новость.
//
// Журнал живёт 10 лет, а люди уходят: у события, автор которого в команде больше не
// значится, подпись — имя, записанное базой в само событие (`eventActorName`), и только
// когда нет и его — «бывший сотрудник», а не пустое место и не идентификатор.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { reopenReasonText } from "@/lib/fuel-audit/month-text";
import { eventActorName } from "@/lib/fuel-audit/month";
import type { FuelAuditMonthEvent } from "@/types/database";

/** Коды причины, которые пишет человек; всё остальное у `reopened` без автора — система. */
const HUMAN_CODES: readonly string[] = ["manual", "verdict_returned"];

/** Событие записала система: «открыт снова» без автора и с системным кодом причины. */
export function isSystemEvent(e: Pick<FuelAuditMonthEvent, "kind" | "actor_id" | "reason_code">): boolean {
  return e.kind === "reopened" && e.actor_id === null && !HUMAN_CODES.includes(e.reason_code);
}

/**
 * События по времени, без повторов: подряд идущие одинаковые системные (тот же вид и тот же
 * код причины) схлопнуты в первое. События людей не схлопываются никогда — каждое из них
 * чьё-то действие с подписью.
 */
export function collapseSystemRepeats<T extends Pick<FuelAuditMonthEvent, "kind" | "actor_id" | "reason_code" | "created_at">>(
  events: readonly T[],
): T[] {
  const sorted = [...events].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at));
  const out: T[] = [];
  for (const e of sorted) {
    const prev = out[out.length - 1];
    if (prev && isSystemEvent(e) && isSystemEvent(prev) && prev.kind === e.kind && prev.reason_code === e.reason_code) continue;
    out.push(e);
  }
  return out;
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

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
  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, "UTC", locale);
  const halfLabel = (e: FuelAuditMonthEvent) => {
    const month = e.month.slice(0, 7);
    const last = new Date(Date.UTC(Number(month.slice(0, 4)), Number(month.slice(5, 7)), 0)).getUTCDate();
    return e.half === 1 ? `${day(`${month}-01`)} – ${day(`${month}-15`)}` : `${day(`${month}-16`)} – ${day(`${month}-${last}`)}`;
  };
  const plateOf = (e: FuelAuditMonthEvent) =>
    (typeof e.details?.plate === "string" && e.details.plate) || (e.vehicle_id ? plates.get(e.vehicle_id) : "") || t(locale, "vehicle");

  const text = (e: FuelAuditMonthEvent): { title: string; extra: string | null } => {
    switch (e.kind) {
      case "closed": {
        const parts = [
          num(e.details?.excluded) > 0 ? tFormat(locale, "fuelJournalClosedExcluded", { n: String(num(e.details.excluded)) }) : null,
          num(e.details?.no_consumption) > 0 ? tFormat(locale, "fuelJournalClosedNoConsumption", { n: String(num(e.details.no_consumption)) }) : null,
          num(e.details?.accepted_halves) > 0 ? tFormat(locale, "fuelJournalClosedAccepted", { n: String(num(e.details.accepted_halves)) }) : null,
        ].filter((p): p is string => p !== null);
        return { title: t(locale, "fuelJournalClosed"), extra: parts.length > 0 ? parts.join(" · ") : null };
      }
      case "reopened":
        return { title: t(locale, "fuelJournalReopened"), extra: reopenReasonText(locale, e) };
      case "vehicle_excluded":
        return { title: tFormat(locale, "fuelJournalExcluded", { plate: plateOf(e) }), extra: e.reason || null };
      case "vehicle_included":
        return { title: tFormat(locale, "fuelJournalIncluded", { plate: plateOf(e) }), extra: null };
      case "half_accepted":
        return {
          title: tFormat(locale, e.details?.no_invoice === true ? "fuelJournalNoInvoice" : "fuelJournalAccepted", { period: halfLabel(e) }),
          extra: e.reason || null,
        };
      case "half_unaccepted":
        return { title: tFormat(locale, "fuelJournalUnaccepted", { period: halfLabel(e) }), extra: null };
      default:
        return { title: t(locale, "fuelJournalOther"), extra: e.reason || null };
    }
  };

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
              const line = text(e);
              const who = isSystemEvent(e)
                ? t(locale, "fuelJournalSystem")
                : (eventActorName(e, names) ?? t(locale, "fuelFormerEmployee"));
              return (
                <li key={e.id} className="text-sm leading-snug">
                  <p className="font-medium">{line.title}</p>
                  {line.extra && <p className="break-words text-xs">{line.extra}</p>}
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
