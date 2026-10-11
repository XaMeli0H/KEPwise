// src/lib/fuel-audit/month-text.ts — слова списка месяцев аудита топлива (спек § 3.4, § 4.2).
// Чистые функции: статус и причина превращаются в ключи и текст локали, порядок строк — тут же.
import { monthLabel } from "@/components/fuel-audit/month-picker";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import type { MonthKey, MonthStatusKind } from "./month";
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

/** «Сентябрь 2026» — тот же формат, что у переключателя месяца в «Заправках». */
export function monthTitle(locale: Locale, month: MonthKey): string {
  return monthLabel(month, locale);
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
