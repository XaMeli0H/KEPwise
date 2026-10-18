// src/components/warenschaden/claim-history.tsx — история требования из журнала
// (audit_entity_events, ветка warenschaden). Отказ функции базы карточку не роняет:
// страница просто не рисует блок (events === null).
//
// У `warenschaden_split_changed` две формы: «Изменить доли» пишет {from, to} с долями,
// «Вернуть в поиск» — {from: {…доли, split_comment, files}, to: null}. Показываем обе.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import { faultLabel, statusLabel } from "@/lib/warenschaden/labels";
import { WARENSCHADEN_FAULTS, WARENSCHADEN_STATUSES } from "@/lib/warenschaden/status";
import type { EntityEvent } from "@/lib/audit/entity-events";
import type { WarenschadenFault, WarenschadenStatus } from "@/types/database";

type Payload = Record<string, unknown>;

const asStatus = (v: unknown): WarenschadenStatus | null =>
  typeof v === "string" && (WARENSCHADEN_STATUSES as readonly string[]).includes(v) ? (v as WarenschadenStatus) : null;
const asFault = (v: unknown): WarenschadenFault | null =>
  typeof v === "string" && (WARENSCHADEN_FAULTS as readonly string[]).includes(v) ? (v as WarenschadenFault) : null;
const asNum = (v: unknown): number | null => {
  if (typeof v === "number" && Number.isFinite(v)) return v;
  if (typeof v === "string" && v.trim() && Number.isFinite(Number(v))) return Number(v);
  return null;
};

/** id водителей из событий смены водителя — их имена спрашивает страница. */
export function claimHistoryDriverIds(events: EntityEvent[]): string[] {
  const out: string[] = [];
  for (const e of events) {
    if (e.action !== "warenschaden_driver_changed") continue;
    const p = (e.payload ?? {}) as Payload;
    for (const k of ["from", "to"]) if (typeof p[k] === "string") out.push(p[k] as string);
  }
  return out;
}

/** «фирма 20,00 € / водитель 54,99 € · grob» или null, если долей в снимке нет. */
function sharesText(v: unknown, locale: Locale): string | null {
  if (!v || typeof v !== "object") return null;
  const s = v as Payload;
  const company = asNum(s.company_eur);
  const driver = asNum(s.driver_eur);
  if (company === null && driver === null) return null;
  const line = tFormat(locale, "uhbEvShares", {
    company: formatNumber(company ?? 0, locale, 2),
    driver: formatNumber(driver ?? 0, locale, 2),
  });
  const fault = asFault(s.fault_level);
  return fault ? `${line} · ${faultLabel(fault, locale)}` : line;
}

function eventText(e: EntityEvent, locale: Locale, names: Map<string, string>): string | null {
  const p = (e.payload ?? {}) as Payload;
  const label = t(locale, `uhbEv_${e.action}`);
  switch (e.action) {
    case "warenschaden_status_changed": {
      const to = asStatus(p.to);
      if (!to) return null;
      const from = asStatus(p.from);
      const line = tFormat(locale, "uhbEv_warenschaden_status_changed", {
        from: from ? statusLabel(from, locale) : "—",
        to: statusLabel(to, locale),
      });
      const shares = sharesText(p.split, locale);
      // Ночной крон «ohne Folgen» (source = sweep): своя подпись со сроком, заметки нет.
      if (p.source === "sweep") {
        const days = asNum(p.days);
        return [line, tFormat(locale, "uhbEvSweep", { days: days === null ? "—" : String(days) })].join(" · ");
      }
      const note = typeof p.note === "string" && p.note.trim() ? p.note.trim() : "";
      return [line, shares, note].filter(Boolean).join(" · ");
    }
    case "warenschaden_driver_changed": {
      const name = (v: unknown) =>
        typeof v === "string" ? names.get(v) || t(locale, "cdrvUnknown") : t(locale, "cdrvUnknown");
      return `${label}: ${name(p.from)} → ${name(p.to)}`;
    }
    case "warenschaden_split_changed": {
      const from = sharesText(p.from, locale) ?? "—";
      const to = sharesText(p.to, locale) ?? "—";
      return `${label}: ${from} → ${to}`;
    }
    case "warenschaden_comment_removed":
    case "warenschaden_expected":
    case "warenschaden_relinked":
    case "warenschaden_month_saved":
      return label;
    default:
      return null;
  }
}

export function ClaimHistory({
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
    .map((e) => ({ e, text: eventText(e, locale, driverNames) }))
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
              <span className="break-words">{text}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
