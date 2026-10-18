// src/lib/complaints/export-rows.ts — строки выгрузки жалоб (чистая логика, без I/O).
import { t, type Locale } from "@/lib/i18n/messages";
import { dateIn } from "@/lib/i18n/datetime";
import { kindLabel, resolutionLabel, statusLabel } from "./labels";
import type { ComplaintListItem } from "./query";

export function complaintExportHeaders(locale: Locale): string[] {
  return [
    t(locale, "cformTaskNo"),
    t(locale, "complaintParcel"),
    t(locale, "cformReceivedOn"),
    t(locale, "cformDeliveredAt"),
    t(locale, "cformTourNo"),
    t(locale, "complaintDriver"),
    t(locale, "complaintType"),
    `${t(locale, "cformCategory")} / ${t(locale, "cformReason")}`,
    t(locale, "cformDue"),
    t(locale, "status"),
    t(locale, "cactOutcome"),
    t(locale, "cexpClosedOn"),
    // Были в прежней выгрузке — не теряем: сумма ущерба и описание.
    t(locale, "complaintValue"),
    t(locale, "complaintDesc"),
  ];
}

/** Одна строка; даты — по календарю фирмы, не по UTC. `extras` — дополнительные посылки жалобы. */
export function complaintExportRow(
  c: ComplaintListItem,
  extras: string[],
  locale: Locale,
  timeZone: string,
): (string | number)[] {
  const cat = [c.carrier_category, c.carrier_reason].filter(Boolean).join(" / ");
  const due = c.due_at
    ? dateIn(c.due_at, timeZone)
    : c.due_legacy
      ? t(locale, "cdueLegacy")
      : "";
  return [
    c.client_task_no ?? "",
    [c.parcel_number, ...extras].join(", "),
    c.occurred_on,
    c.delivered_at ? dateIn(c.delivered_at, timeZone) : "",
    c.client_tour_no ?? "",
    c.driverName,
    kindLabel(c.kind, locale),
    cat,
    due,
    statusLabel(c.status, locale),
    resolutionLabel(c.resolution, locale),
    c.closed_at ? dateIn(c.closed_at, timeZone) : "",
    Number(Number(c.value).toFixed(2)),
    (c.description ?? "").replace(/[\r\n]+/g, " "),
  ];
}
