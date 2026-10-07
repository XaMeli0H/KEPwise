// Шапка экрана месяца «Рабочего времени» (спек § 8): переключатель месяца,
// исправленные после выгрузки месяцы, фильтры и плашки. Серверные компоненты:
// перевод через t(locale), словарь в браузер не уезжает.
//
// Переключатель месяца (`MonthNav`) не ждёт данных — стоит над Suspense, как у
// листа «Использование машин». Остальное (`MonthHeader`) приходит вместе с
// таблицей: отмеченные месяцы, счётчики фильтров и плашки берутся из вида месяца.
import Link from "next/link";
import type { ReactNode } from "react";
import { canEditModule, isAdmin, type OrgSessionContext } from "@/lib/auth/session";
import { dateIn, intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, type Locale } from "@/lib/i18n/messages";
import { employeesListRight } from "@/lib/personnel/roster-view";
import { shiftMonth } from "@/lib/fleet-usage/calendar";
import { AppIcon } from "@/components/ui/app-icon";
import { FILTER_LABEL_KEY, WORKTIME_FILTERS, filterCounts, monthHref, type WorktimeFilter } from "@/lib/worktime/board";
import type { WorktimeMonthView } from "@/lib/worktime/view";

const navLink = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-muted";

const chipClass = (active: boolean) =>
  `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
    active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
  }`;

/** «Сентябрь 2026 г.» — заглавная только первая буква (CSS capitalize дал бы «2026 Г.»). */
export function monthLabel(month: string, locale: Locale, style: "long" | "short" = "long"): string {
  const s = new Intl.DateTimeFormat(intlLocale(locale), { month: style, year: "numeric", timeZone: "UTC" }).format(
    new Date(`${month}-01T00:00:00Z`),
  );
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Месяц ‹ ›. Дальше следующего месяца не листается (как resolveMonth). */
export function MonthNav({ month, today, locale }: { month: string; today: string; locale: Locale }) {
  const prev = shiftMonth(month, -1);
  const next = shiftMonth(month, 1);
  const canNext = next <= shiftMonth(today.slice(0, 7), 1);
  const label = monthLabel(month, locale);
  return (
    <nav className="flex items-center justify-between gap-2 rounded-xl bg-card p-1 shadow-sm" aria-label={label}>
      <Link replace scroll={false} href={monthHref(prev)} aria-label={t(locale, "prevMonth")} className={navLink}>
        <AppIcon name="chevron" className="size-5 rotate-90" />
      </Link>
      <span className="text-sm font-semibold">{label}</span>
      {canNext ? (
        <Link replace scroll={false} href={monthHref(next)} aria-label={t(locale, "nextMonth")} className={navLink}>
          <AppIcon name="chevron" className="size-5 -rotate-90" />
        </Link>
      ) : (
        <span className="min-h-11 min-w-11" aria-hidden="true" />
      )}
    </nav>
  );
}

/** Кому какие ссылки в плашках показывать: ссылка не должна обещать недоступный раздел. */
export function headerRights(session: OrgSessionContext): { canSeeEmployees: boolean; canSetState: boolean } {
  return {
    canSeeEmployees: employeesListRight(session),
    canSetState: isAdmin(session) || canEditModule(session, "depots"),
  };
}

function Banner({ tone, children }: { tone: "warn" | "info"; children: ReactNode }) {
  return (
    <p
      className={`rounded-xl px-3 py-2 text-xs ${
        tone === "warn" ? "border border-warning/40 bg-warning/10 text-foreground" : "bg-card text-muted-foreground shadow-sm"
      }`}
    >
      {children}
    </p>
  );
}

const inlineLink = "font-medium text-foreground underline underline-offset-2";

export function MonthHeader({
  view,
  filter,
  locale,
  timezone,
  rights,
  actions,
}: {
  view: WorktimeMonthView;
  filter: WorktimeFilter;
  locale: Locale;
  timezone: string | null;
  rights: { canSeeEmployees: boolean; canSetState: boolean };
  /**
   * Слот кнопок месяца: «Брутто из Excel», «Дата выплаты», «Добавить в месяц» (MonthActions, T11),
   * «Выгрузить» / «Скачать» (T12). Нет права — слот пуст.
   */
  actions?: ReactNode;
}) {
  const counts = filterCounts(view);
  const anyone = view.rows.length > 0 || view.trackingOff.length > 0;
  // «Учёт не ведётся» — редкий случай: чип показываем, только когда такие люди есть.
  const filters = WORKTIME_FILTERS.filter((f) => f !== "tracking_off" || counts.tracking_off > 0 || filter === f);
  const exportedDay = view.exportedAt ? dateIn(view.exportedAt, timezone) : null;
  const ddmm = (d: string) => `${d.slice(8, 10)}.${d.slice(5, 7)}.`;

  return (
    <div className="space-y-2">
      {view.changedMonths.length > 0 && (
        <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted-foreground">
          <span>{t(locale, "wtChangedMonths")}</span>
          {view.changedMonths.map((m) => (
            <Link
              key={m}
              replace
              scroll={false}
              prefetch={false}
              href={`/worktime?month=${m}`}
              aria-current={m === view.month ? "page" : undefined}
              className="rounded-full bg-warning/15 px-2 py-0.5 font-medium text-foreground"
            >
              {monthLabel(m, locale, "short")}
            </Link>
          ))}
        </p>
      )}

      {actions ? <div className="flex flex-wrap items-center gap-2">{actions}</div> : null}

      {anyone && (
        <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "wtFilterLabel")}>
          {filters.map((f) => (
            <Link
              key={f}
              replace
              scroll={false}
              prefetch={false}
              href={monthHref(view.month, f)}
              aria-current={filter === f ? "page" : undefined}
              className={chipClass(filter === f)}
            >
              {t(locale, FILTER_LABEL_KEY[f])} · {counts[f]}
            </Link>
          ))}
        </nav>
      )}

      {view.changedAfterExport && (
        <Banner tone="warn">
          {/* Ставку минималки поправила платформа: в строках разницы часов нет, причину называем прямо. */}
          {view.changedByRate
            ? t(locale, "wtBannerRateChanged")
            : exportedDay
              ? tFormat(locale, "wtBannerChangedAfterExport", { date: ddmm(exportedDay) })
              : t(locale, "wtBannerChangedAfterExportNoDate")}
        </Banner>
      )}
      {!view.changedAfterExport && exportedDay && (
        <p className="text-xs text-muted-foreground">{tFormat(locale, "wtExportedOn", { date: ddmm(exportedDay) })}</p>
      )}
      {!view.rate && <Banner tone="warn">{t(locale, "wtBannerNoRate")}</Banner>}
      {view.unknownTypeCount > 0 && (
        <Banner tone="info">
          {tFormat(locale, "wtBannerUnknownType", { n: view.unknownTypeCount })}
          {rights.canSeeEmployees && (
            <>
              {" "}
              <Link href="/employees" className={inlineLink}>
                {t(locale, "wtToEmployees")}
              </Link>
            </>
          )}
        </Banner>
      )}
      {view.federalStateMissing && (
        <Banner tone="info">
          {t(locale, "wtBannerNoState")}{" "}
          {rights.canSetState ? (
            <Link href="/settings/depots" className={inlineLink}>
              {t(locale, "holidaysNoStateSet")}
            </Link>
          ) : (
            t(locale, "holidaysNoStateAsk")
          )}
        </Banner>
      )}
      {view.masked && <Banner tone="info">{t(locale, "wtBannerMasked")}</Banner>}
      <p className="text-xs text-muted-foreground">{t(locale, "wtBannerPaper")}</p>
    </div>
  );
}
