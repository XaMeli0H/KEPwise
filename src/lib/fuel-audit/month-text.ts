// src/lib/fuel-audit/month-text.ts — слова списка месяцев аудита топлива (спек § 3.4, § 4.2).
// Чистые функции: статус и причина превращаются в ключи и текст локали, порядок строк — тут же.
import { intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { activeMarks, type MonthKey, type MonthStatusKind } from "./month";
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

/**
 * «Сентябрь 2026» на языке человека: название месяца и год, первая буква строки заглавная,
 * без «г.»/«р.» (их даёт Intl для ru/ro и т.п.). Собрано из частей, а не вычищено из текста;
 * полдень UTC — чтобы пояс не сдвинул месяц. Заглавную ставим здесь — CSS `capitalize`
 * поднял бы и «г.».
 */
export function monthLabel(month: MonthKey, locale: Locale): string {
  const loc = intlLocale(locale);
  const parts = new Intl.DateTimeFormat(loc, { month: "long", year: "numeric", timeZone: "UTC" }).formatToParts(
    new Date(`${month}-15T12:00:00Z`),
  );
  const name = parts.find((p) => p.type === "month")?.value ?? "";
  const year = parts.find((p) => p.type === "year")?.value ?? "";
  const text = `${name} ${year}`.trim();
  return text.charAt(0).toLocaleUpperCase(loc) + text.slice(1);
}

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

/** Статусы, в которых от человека ждут действия: у строки кнопка «Продолжить». */
export function needsAction(kind: MonthStatusKind): boolean {
  return kind === "reopened" || kind === "in_work" || kind === "ready" || kind === "waiting_invoice";
}

/** Причина «открыт снова» словами. Нет события — защитный общий текст (§ 3.4, строка 3). */
export function reopenReasonText(locale: Locale, ev: FuelAuditMonthEvent | null): string {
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
