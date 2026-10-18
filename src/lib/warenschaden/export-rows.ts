// src/lib/warenschaden/export-rows.ts — строки выгрузки Warenschaden (чистая логика, без I/O).
import { t, type Locale } from "@/lib/i18n/messages";
import { dateIn } from "@/lib/i18n/datetime";
import type { WarenschadenFault } from "@/types/database";
import { faultLabel, kindLabel, statusLabel } from "./labels";
import type { WarenschadenListItem } from "./query";
import type { MonthSummary } from "./stats";

const FAULTS: WarenschadenFault[] = ["light", "medium", "gross", "intent"];

export function warenschadenExportHeaders(locale: Locale): string[] {
  return [
    t(locale, "uhbColParcel"),
    t(locale, "uhbColClaimNo"),
    t(locale, "uhbColReceived"),
    t(locale, "uhbColStatus"),
    t(locale, "uhbColKind"),
    t(locale, "uhbColAmount"),
    t(locale, "uhbColDriver"),
    t(locale, "uhbColTour"),
    t(locale, "uhbColDue"),
    t(locale, "uhbColClosed"),
    t(locale, "uhbColCompany"),
    t(locale, "uhbColDriverShare"),
    t(locale, "uhbColFault"),
    t(locale, "uhbColNoPrior"),
    t(locale, "uhbColComplaint"),
  ];
}

const money = (v: number | null | undefined): number | "" => (v === null || v === undefined ? "" : Number(Number(v).toFixed(2)));

/**
 * Одна строка; даты — по календарю фирмы. Сумма `expected` и доли не-`lost` — пустые ячейки:
 * доли существуют только у потерянного, остальное — не ноль, а «ещё нет».
 */
export function warenschadenExportRow(item: WarenschadenListItem, locale: Locale, timeZone: string): (string | number)[] {
  const lost = item.status === "lost";
  return [
    item.parcel_number,
    item.client_claim_no ?? "",
    item.received_on ?? "",
    statusLabel(item.status, locale),
    item.kind ? kindLabel(item.kind, locale) : "",
    money(item.amount_eur),
    item.driverName,
    item.client_tour_no,
    item.search_due_at ? dateIn(item.search_due_at, timeZone) : "",
    item.closed_at ? dateIn(item.closed_at, timeZone) : "",
    lost ? money(item.company_eur) : "",
    lost ? money(item.driver_eur) : "",
    lost && item.fault_level ? faultLabel(item.fault_level, locale) : "",
    item.no_prior_complaint ? t(locale, "yes") : "",
    item.complaintRef?.client_task_no ?? "",
  ];
}

export function driverShareHeaders(locale: Locale): string[] {
  return [
    t(locale, "uhbColDriver"),
    t(locale, "uhbEmpCount"),
    t(locale, "uhbColAmount"),
    t(locale, "uhbColCompany"),
    t(locale, "uhbColDriverShare"),
    ...FAULTS.map((f) => `${t(locale, "uhbColDriverShare")}: ${faultLabel(f, locale)}`),
  ];
}

/** «Доли водителей» за месяц: по водителю — сколько требований, суммы и доля по степени вины. Имя — из `names`, не id. */
export function driverShareRows(summary: MonthSummary, names: ReadonlyMap<string, string>, locale: Locale): (string | number)[][] {
  return summary.byDriver.map((d) => [
    (d.driverId ? names.get(d.driverId) : "") || t(locale, "noDriver"),
    d.count,
    d.amount,
    d.company,
    d.driver,
    ...FAULTS.map((f) => d.byFault[f]),
  ]);
}
