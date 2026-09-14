// Список передач машины или сотрудника: дата, направление, кто, пробег.
//
// В карточке машины подпись — имя водителя, в карточке сотрудника — номер
// машины: повторять то, что и так написано в заголовке карточки, незачем.
import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import type { HandoverHistoryRow } from "@/lib/fleet/handover-history";

export function HandoverHistorySection({
  rows,
  locale,
  show = "employee",
}: {
  rows: HandoverHistoryRow[];
  locale: Locale;
  /** Что писать второй строкой: имя водителя или номер машины. */
  show?: "employee" | "vehicle";
}) {
  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "handoverHistoryTitle")}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "handoverHistoryEmpty")}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.id}>
              <Link
                href={r.reportUrl}
                // Отчёт — route handler, не страница: без этого Link префетчит его как RSC и получает 404.
                prefetch={false}
                target="_blank"
                rel="noopener"
                className="flex items-center justify-between gap-2 rounded-xl border border-border p-2.5 text-sm active:opacity-80"
              >
                <span className="min-w-0">
                  <span className="block font-medium">
                    {t(locale, r.direction === "issued" ? "handoverWasIssued" : "handoverWasReturned")}
                  </span>
                  <span className="block truncate text-xs text-muted-foreground">
                    {show === "employee" ? (r.employeeName ?? "—") : r.vehicleLabel}
                  </span>
                </span>
                <span className="shrink-0 text-right text-xs text-muted-foreground">
                  <span className="block">{formatDate(r.date, null, locale)}</span>
                  {/* Единица — из словаря: «км» кириллицей стояло во всех шести языках. */}
                  <span className="block">
                    {r.odometerKm.toLocaleString(locale)} {t(locale, "km")}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
