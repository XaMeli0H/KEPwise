// src/lib/fuel-audit/month-text.ts — слова списка месяцев аудита топлива (спек § 3.4, § 4.2).
// Чистые функции: статус и причина превращаются в ключи и текст локали, порядок строк — тут же.
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { activeMarks, isCollectedClose, type MonthKey, type MonthStatusKind } from "./month";
import type { MonthView } from "./month-server";
import type { FuelAuditMonthEvent } from "@/types/database";

const STATUS_KEY: Record<MonthStatusKind, string> = {
  before_start: "fuelStBeforeStart",
  running: "fuelStRunning",
  reopened: "fuelStReopened",
  closed: "fuelStClosed",
  empty: "fuelStEmpty",
  waiting_invoice: "fuelStWaitingInvoice",
  in_work: "fuelStInWork",
  ready: "fuelStReady",
};

/** Ключ словаря для статуса словами. */
export function statusLabelKey(kind: MonthStatusKind): string {
  return STATUS_KEY[kind];
}

export { monthLabel } from "./month-label";

/**
 * Месяцы старше `olderThan` (и не раньше `from`, если задан), где последнее из closed/reopened —
 * `reopened`: закрывали, потом открыли снова, и месяц ждёт работы. От новых к старым.
 * Лёгкая замена загрузчику для месяцев за окном списка: счётчика «осталось N» тут нет.
 */
export function reopenedBefore(
  events: readonly FuelAuditMonthEvent[],
  olderThan: MonthKey,
  from: MonthKey | null = null,
): MonthKey[] {
  const byMonth = new Map<MonthKey, FuelAuditMonthEvent[]>();
  for (const e of events) {
    const m = e.month.slice(0, 7);
    if (m >= olderThan || (from && m < from)) continue;
    byMonth.set(m, [...(byMonth.get(m) ?? []), e]);
  }
  return [...byMonth.entries()]
    .filter(([, evs]) => activeMarks(evs).lastCloseOrReopen?.kind === "reopened")
    .map(([m]) => m)
    .sort()
    .reverse();
}

/** Строка журнала без `details`: вместо них — только признак позднего сбора (`details->collected`). */
export type LightJournalRow = Omit<FuelAuditMonthEvent, "details"> & { collected: unknown };

/**
 * Лёгкая выборка журнала → события для `reopenedBefore`. Списку месяцев из `details` нужен один
 * признак — «итог собран позже» (`isCollectedClose`), а снимки итога весят килобайты на месяц:
 * читать их ради списка незачем. Признак — только честное `true`, как у пересчёта
 * (month-reopen-server.ts).
 */
export function lightJournalEvents(rows: readonly LightJournalRow[]): FuelAuditMonthEvent[] {
  return rows.map(({ collected, ...e }) => ({ ...e, details: collected === true ? { collected: true } : {} }));
}

/** Статусы, в которых от человека ждут действия: у строки кнопка «Продолжить». */
export function needsAction(kind: MonthStatusKind): boolean {
  return kind === "reopened" || kind === "in_work" || kind === "ready" || kind === "waiting_invoice";
}

const num = (v: unknown): number => (typeof v === "number" && Number.isFinite(v) ? v : 0);

/**
 * Строка журнала у `closed`: заголовок («Закрыт» или «Итог собран» у позднего сбора) и под ним
 * счётчики закрытия и примечание человека отдельной строкой. Пустое примечание строки не даёт.
 */
export function closedEventText(locale: Locale, e: Pick<FuelAuditMonthEvent, "kind" | "reason" | "details">): { title: string; extra: string | null } {
  const d = e.details ?? {};
  const counters = [
    num(d.excluded) > 0 ? tFormat(locale, "fuelJournalClosedExcluded", { n: String(num(d.excluded)) }) : null,
    num(d.no_consumption) > 0 ? tFormat(locale, "fuelJournalClosedNoConsumption", { n: String(num(d.no_consumption)) }) : null,
    num(d.accepted_halves) > 0 ? tFormat(locale, "fuelJournalClosedAccepted", { n: String(num(d.accepted_halves)) }) : null,
  ].filter((p): p is string => p !== null).join(" · ");
  const note = (e.reason ?? "").trim();
  return {
    title: t(locale, isCollectedClose(e) ? "fuelJournalSummaryCollected" : "fuelJournalClosed"),
    extra: [counters, note].filter((p) => p !== "").join("\n") || null,
  };
}

/** Причина «открыт снова» словами. Нет события — защитный общий текст (§ 3.4, строка 3). */
export function reopenReasonText(
  locale: Locale,
  ev: Pick<FuelAuditMonthEvent, "reason_code" | "reason" | "details"> | null,
): string {
  if (!ev) return t(locale, "fuelReopenGeneric");
  const d = ev.details ?? {};
  switch (ev.reason_code) {
    case "new_invoice": {
      const doc = typeof d.doc_no === "string" && d.doc_no ? d.doc_no : null;
      return doc ? tFormat(locale, "fuelReopenNewInvoice", { doc }) : t(locale, "fuelReopenNewInvoicePlain");
    }
    case "new_statement":
      return t(locale, "fuelReopenNewStatement");
    case "file_rolled_back":
      return t(locale, "fuelReopenFileRolledBack");
    case "invoice_total_changed":
      return t(locale, "fuelReopenInvoiceChanged");
    case "new_hard_findings":
      return tFormat(locale, "fuelReopenHardFindings", { count: String(Number(d.count) || 0) });
    case "odometer_missing":
      return t(locale, "fuelReopenOdometer");
    // Общий системный код: остались хвосты без более точной причины (одни мягкие находки).
    case "leftovers":
      return t(locale, "fuelReopenGeneric");
    case "verdict_returned":
      return ev.reason ? `${t(locale, "fuelReopenVerdictReturned")}: ${ev.reason}` : t(locale, "fuelReopenVerdictReturned");
    case "manual":
      return ev.reason || t(locale, "fuelReopenGeneric");
    default:
      return ev.reason || t(locale, "fuelReopenGeneric");
  }
}

function group(kind: MonthStatusKind): number {
  if (needsAction(kind)) return 0;
  if (kind === "running") return 1;
  return 2;
}

/** Порядок § 4.2: что требует действия, затем идущий месяц, затем остальное; внутри — новые выше. */
export function sortMonths<T extends Pick<MonthView, "month" | "status">>(views: readonly T[]): T[] {
  return [...views].sort((a, b) => group(a.status) - group(b.status) || (a.month < b.month ? 1 : a.month > b.month ? -1 : 0));
}
