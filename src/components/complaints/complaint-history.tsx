// src/components/complaints/complaint-history.tsx — история изменений жалобы из журнала
// (audit_entity_events, ветка complaint). Отказ функции базы карточку не роняет: страница
// просто не рисует этот блок (events === null).
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDate, formatDateTime } from "@/lib/i18n/datetime";
import { COMPLAINT_STATUSES, statusLabel } from "@/lib/complaints/labels";
import type { EntityEvent } from "@/lib/audit/entity-events";
import { legacyClientValue } from "@/lib/org/client-legacy";
import type { ComplaintStatus } from "@/types/database";

type Payload = Record<string, unknown>;

// Журнал не переписывается: записи до 270 несут старый статус ожидания (см. client-legacy.ts) — читаем его как `waiting_client`.
const asStatus = (v: unknown): ComplaintStatus | null => {
  if (typeof v !== "string") return null;
  const s = legacyClientValue(v);
  return (COMPLAINT_STATUSES as readonly string[]).includes(s) ? (s as ComplaintStatus) : null;
};

/** id водителей, упомянутых в событиях смены водителя — их имена спрашивает страница. */
export function historyDriverIds(events: EntityEvent[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (e.action !== "complaint_driver_changed") continue;
    const p = (e.payload ?? {}) as Payload;
    for (const k of ["from", "to"]) if (typeof p[k] === "string") out.push(p[k] as string);
  }
  return out;
}

export function historyEventText(e: EntityEvent, locale: Locale, tz: string, names: Map<string, string>): string | null {
  const p = (e.payload ?? {}) as Payload;
  switch (e.action) {
    case "complaint_status_changed": {
      const from = asStatus(p.from);
      const to = asStatus(p.to);
      if (!to) return null;
      const line = tFormat(locale, "cevtStatus", {
        from: from ? statusLabel(from, locale) : "—",
        to: statusLabel(to, locale),
      });
      // «Вернуть в работу» ставит новый срок — его и показываем.
      if (to === "open" && typeof p.due_at === "string") {
        return `${line} · ${tFormat(locale, "cevtDue", { date: formatDate(p.due_at, tz, locale) })}`;
      }
      return line;
    }
    case "complaint_driver_changed": {
      const name = (v: unknown) =>
        typeof v === "string" ? names.get(v) || t(locale, "cdrvUnknown") : t(locale, "cdrvUnknown");
      return tFormat(locale, "cevtDriver", { from: name(p.from), to: name(p.to) });
    }
    case "complaint_comment_removed":
      return t(locale, "cevtCommentRemoved");
    default:
      return null;
  }
}

export function ComplaintHistory({
  events,
  locale,
  timeZone,
  driverNames,
}: {
  events: EntityEvent[];
  locale: Locale;
  timeZone: string;
  driverNames: Map<string, string>;
}) {
  const rows = events
    .map((e) => ({ e, text: historyEventText(e, locale, timeZone, driverNames) }))
    .filter((r): r is { e: EntityEvent; text: string } => Boolean(r.text));
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "dmgHistory")}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "historyNone")}</p>
      ) : (
        <ul className="space-y-1.5 text-sm">
          {rows.map(({ e, text }) => (
            <li key={e.id} className="flex flex-wrap items-baseline gap-x-2">
              <span className="text-xs text-muted-foreground">{formatDateTime(e.created_at, timeZone, locale)}</span>
              <span>{text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
