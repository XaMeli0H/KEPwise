// Список передач машины или сотрудника: дата, направление, кто, пробег.
//
// В карточке машины подпись — имя водителя, в карточке сотрудника — номер
// машины: повторять то, что и так написано в заголовке карточки, незачем.
//
// Пробег акта с опечаткой (221): число в акте подписано и не меняется, поэтому здесь
// оно зачёркнуто рядом с верным, а под строкой — причина исправления. Исправляет тут же,
// карандашом у акта, только админ фирмы — обычным сотрудникам кнопка не нужна (05.10).
import { AppIcon } from "@/components/ui/app-icon";
import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";
import { formatDate } from "@/lib/i18n/datetime";
import type { HandoverHistoryRow } from "@/lib/fleet/handover-history";
import { OdometerTraceBadge } from "@/components/fleet/odometer-trace-badge";
import { ActOdometerFix } from "@/components/fleet/act-odometer-fix";

export function HandoverHistorySection({
  rows,
  locale,
  show = "employee",
  canCorrect = false,
}: {
  rows: HandoverHistoryRow[];
  locale: Locale;
  /** Что писать второй строкой: имя водителя или номер машины. */
  show?: "employee" | "vehicle";
  /** Право исправить пробег акта — только админ фирмы (владелец 05.10; гард действия тот же). */
  canCorrect?: boolean;
}) {
  // withPencil — место справа под карандаш исправления (он лежит поверх карточки).
  const actLink = (r: HandoverHistoryRow, withPencil = false) => (
    <Link
      href={r.reportUrl}
      // Отчёт — route handler, не страница: без этого Link префетчит его как RSC и получает 404.
      prefetch={false}
      target="_blank"
      rel="noopener"
      className={`flex items-center justify-between gap-2 rounded-xl border border-border p-2.5 text-sm active:opacity-80 ${withPencil ? "pr-11" : ""}`}
    >
      <span className="min-w-0">
        <span className="block font-medium">
          {t(locale, r.direction === "issued" ? "handoverWasIssued" : "handoverWasReturned")}
        </span>
        <span className="block truncate text-xs text-muted-foreground">
          {show === "employee" ? (r.employeeName ?? "—") : r.vehicleLabel}
        </span>
        {/* Ответственный — тот, кто оформил акт (решение владельца 05.10). */}
        <span className="block truncate text-[11px] text-muted-foreground/80">
          <AppIcon name="user" className="inline size-3 -translate-y-px" /> {t(locale, "authorResponsible")}:{" "}
          {r.responsibleName || "—"}
        </span>
      </span>
      <span className="shrink-0 text-right text-xs text-muted-foreground">
        <span className="block">{formatDate(r.date, null, locale)}</span>
        {/* Единица — из словаря: «км» кириллицей стояло во всех шести языках. */}
        {r.odometerFix ? (
          <span className="block">
            <s>{r.odometerKm.toLocaleString(locale)}</s>
            {r.odometerFix.correctKm != null && (
              <> → <span className="font-medium text-foreground">{r.odometerFix.correctKm.toLocaleString(locale)}</span></>
            )}{" "}
            {t(locale, "km")}
          </span>
        ) : (
          <span className="block">
            {r.odometerKm.toLocaleString(locale)} {t(locale, "km")}
          </span>
        )}
        {/* Исправленный пробег уже не «число трекера» — пометку показываем только у акта как есть. */}
        {!r.odometerFix && (
          <span className="block">
            <OdometerTraceBadge trace={r.odometerTrace} />
          </span>
        )}
      </span>
    </Link>
  );

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <p className="mb-3 text-sm font-semibold">{t(locale, "handoverHistoryTitle")}</p>
      {rows.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "handoverHistoryEmpty")}</p>
      ) : (
        <ul className="space-y-1.5">
          {rows.map((r) => (
            <li key={r.id}>
              {canCorrect && r.odometerCorrectable && !r.odometerFix ? (
                <ActOdometerFix handoverId={r.id}>{actLink(r, true)}</ActOdometerFix>
              ) : (
                actLink(r)
              )}
              {r.odometerFix && (
                <p className="px-2.5 pt-1 text-[11px] text-muted-foreground">
                  {t(locale, "odoActFixed")}
                  {r.odometerFix.reason ? `: ${r.odometerFix.reason}` : ""}
                </p>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
