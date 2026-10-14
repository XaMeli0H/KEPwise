import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { AppIcon } from "@/components/ui/app-icon";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule, hasAiAccess } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDate, todayIn } from "@/lib/i18n/datetime";
import { aiOrgConfigured } from "@/lib/ai/client";
import { getComplaints, getComplaintDriverOptions } from "@/lib/complaints/query";
import { orgHolidays } from "@/lib/complaints/people-server";
import { complaintStatsByDriver, monthlyComplaintStats } from "@/lib/complaints/stats";
import { typeLabel, glsLabel, internalLabel } from "@/lib/complaints/labels";
import { SectionMenu } from "@/components/ui/section-menu";
import { BarChart } from "@/components/ui/bar-chart";
import { StatTable } from "@/components/ui/stat-table";
import { DriverStatFilter } from "@/components/complaints/driver-stat-filter";
import { PERIODS, DEFAULT_PERIOD, isPeriod, periodRange, monthLabel, type Period } from "@/lib/period";

const PERIOD_LABEL: Record<Period, string> = {
  month: "periodMonth",
  quarter: "periodQuarter",
  year: "periodYear",
  all: "periodAll",
};

export default async function ComplaintsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; period?: string; driver?: string; year?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);

  const sp = await searchParams;
  const tab = sp.tab === "stats" ? "stats" : "log";
  const period = isPeriod(sp.period) ? sp.period : DEFAULT_PERIOD;
  const driver = sp.driver ?? "";
  // «Сегодня» — по календарю фирмы: с полуночи до двух по Берлину UTC ещё вчера.
  const today = todayIn(session.organization.timezone);
  const orgId = session.organization.id;
  const canEdit = canEditModule(session, "claims");
  // «С фото» — распознавание ИИ: без права на ИИ или без ключа фирмы пункт вёл
  // на экран, где каждая бумага падала с «Не распозналось». Ключ проверяем,
  // только когда пункт вообще может появиться.
  const aiPossible = canEdit && hasAiAccess(session);

  // Берём всё разом — фильтруем по периоду/водителю в памяти (объёмы пилота малы).
  // Независимые чтения — одной волной. strict: сбой чтения — граница ошибок,
  // а не «Нет жалоб».
  const [all, drivers, aiKey] = await Promise.all([
    orgHolidays(session).then(({ holidays }) =>
      getComplaints(orgId, null, undefined, { strict: true, holidays, timeZone: session.organization!.timezone }),
    ),
    tab === "stats" ? getComplaintDriverOptions(orgId, today) : Promise.resolve([]),
    aiPossible ? aiOrgConfigured(orgId) : Promise.resolve(false),
  ]);

  const tabCls = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t(locale, "claims")}</h1>
        <SectionMenu
          items={[
            ...(canEdit
              ? [{ label: t(locale, "complaintAdd"), href: "/complaints/new", icon: "plus" as const }]
              : []),
            ...(aiPossible && aiKey
              ? [{ label: t(locale, "cbatchButton"), href: "/complaints/from-photos", icon: "camera" as const }]
              : []),
            { label: t(locale, "exportExcel"), href: "/api/complaints/export", icon: "chart" as const },
            { label: t(locale, "exportPdf"), href: "/api/complaints/export?format=pdf", icon: "chart" as const },
          ]}
        />
      </div>

      <div className="flex gap-2">
        <Link replace href="/complaints" scroll={false} className={tabCls(tab === "log")}>
          {t(locale, "claims")}
        </Link>
        <Link replace href="/complaints?tab=stats" scroll={false} className={tabCls(tab === "stats")}>
          {t(locale, "statistics")}
        </Link>
      </div>

      {tab === "log" ? (
        <LogTab all={all} period={period} today={today} locale={locale} />
      ) : (
        <StatsTab
          all={all}
          drivers={drivers}
          period={period}
          driver={driver}
          reqYear={Number(sp.year)}
          today={today}
          locale={locale}
        />
      )}
    </div>
  );
}

function inRange(date: string, range: { from: string; to: string } | null) {
  return !range || (date >= range.from && date <= range.to);
}

function LogTab({
  all,
  period,
  today,
  locale,
}: {
  all: Awaited<ReturnType<typeof getComplaints>>;
  period: Period;
  today: string;
  locale: ReturnType<typeof resolveLocale>;
}) {
  const range = period === "all" ? null : periodRange(period, today);
  const complaints = all.filter((c) => inRange(c.occurred_on, range));

  return (
    <>
      <PeriodPills basePath="/complaints" period={period} locale={locale} />

      {complaints.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t(locale, "complaintNone")}</p>
      ) : (
        <div className="stagger space-y-2">
          {complaints.map((c) => (
            <Link prefetch={false} key={c.id} href={`/complaints/${c.id}`} className="block rounded-2xl bg-card p-4 shadow-sm">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold">
                    {c.parcel_number || typeLabel(c.type, locale)}{" "}
                    <span className="text-xs font-normal text-muted-foreground">· {formatDate(c.occurred_on, null, locale)}</span>
                  </p>
                  <p className="truncate text-sm text-muted-foreground">
                    {c.driverName || t(locale, "noDriver")} · {typeLabel(c.type, locale)}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {glsLabel(c.gls_status, locale)} · {internalLabel(c.internal_status, locale)}
                    {c.deadline.tone === "overdue" ? (
                      <span className="text-danger"> · <AppIcon name="warn" className="inline size-3 -translate-y-px" /> {t(locale, "complaintOverdue")}</span>
                    ) : null}
                    {c.authorName ? <> · <AppIcon name="user" className="inline size-3 -translate-y-px" /> {c.authorName}</> : ""}
                  </p>
                </div>
                {c.value > 0 && <p className="shrink-0 pl-2 text-right font-semibold">{c.value.toFixed(0)} €</p>}
              </div>
            </Link>
          ))}
        </div>
      )}
    </>
  );
}

function StatsTab({
  all,
  drivers,
  period,
  driver,
  reqYear,
  today,
  locale,
}: {
  all: Awaited<ReturnType<typeof getComplaints>>;
  drivers: Awaited<ReturnType<typeof getComplaintDriverOptions>>;
  period: Period;
  driver: string;
  reqYear: number;
  today: string;
  locale: ReturnType<typeof resolveLocale>;
}) {
  // «Всё» — браузер по годам (12 столбцов/год + стрелки ◂▸).
  const dataYears = [...new Set(all.map((c) => Number(c.occurred_on.slice(0, 4))))].sort((a, b) => a - b);
  const minYear = dataYears[0] ?? Number(today.slice(0, 4));
  const maxYear = dataYears[dataYears.length - 1] ?? Number(today.slice(0, 4));
  const year =
    period === "all"
      ? Math.min(maxYear, Math.max(minYear, Number.isFinite(reqYear) ? reqYear : maxYear))
      : null;
  const range =
    period === "all"
      ? year != null
        ? { from: `${year}-01-01`, to: `${year}-12-31` }
        : null
      : periodRange(period, today);

  const scoped = all.filter(
    (c) => (!driver || c.driver_id === driver) && inRange(c.occurred_on, range),
  );
  // Пустые месяцы — нулями; будущие месяцы текущего года не рисуем.
  const monthly = monthlyComplaintStats(
    scoped,
    range ? { from: range.from, to: range.to < today ? range.to : today } : null,
  );
  const totalCount = scoped.length;
  const totalValue = scoped.reduce((s, c) => s + c.value, 0);
  const chartPoints = monthly.map((m) => ({ label: m.month.slice(5, 7), value: m.count }));
  const tableAsc = monthly.map((m, i) => ({
    label: monthLabel(m.month, locale),
    value: m.count,
    delta: i > 0 ? m.count - monthly[i - 1].count : null,
  }));
  const tableRows = [...tableAsc].reverse(); // новые сверху
  const leaderboard = driver ? [] : complaintStatsByDriver(scoped);

  const driverQS = driver ? `&driver=${driver}` : "";

  return (
    <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
      <DriverStatFilter drivers={drivers} value={driver} period={period} />

      <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
        {PERIODS.map((p) => {
          const href = `/complaints?tab=stats${p === DEFAULT_PERIOD ? "" : `&period=${p}`}${driverQS}`;
          const active = period === p;
          return (
            <Link replace
              key={p}
              href={href}
              scroll={false}
              className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
                active
                  ? "border-accent bg-accent text-accent-foreground"
                  : "border-border bg-card text-muted-foreground"
              }`}
            >
              {t(locale, PERIOD_LABEL[p])}
            </Link>
          );
        })}
      </div>

      {period === "all" && year != null && (
        <div className="flex items-center justify-center gap-6">
          <Link replace
            href={`/complaints?tab=stats&period=all&year=${year - 1}${driverQS}`}
            scroll={false}
            aria-label="‹"
            className={`rounded-lg px-3 py-1 text-lg leading-none ${year <= minYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
          >
            ‹
          </Link>
          <span className="min-w-12 text-center text-sm font-bold tabular-nums">{year}</span>
          <Link replace
            href={`/complaints?tab=stats&period=all&year=${year + 1}${driverQS}`}
            scroll={false}
            aria-label="›"
            className={`rounded-lg px-3 py-1 text-lg leading-none ${year >= maxYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
          >
            ›
          </Link>
        </div>
      )}

      {totalCount === 0 ? (
        <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "complaintNone")}</p>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <div>
              <p className="text-xs uppercase tracking-wide text-muted-foreground">{t(locale, "complaintCount")}</p>
              <p className="text-2xl font-bold tabular-nums">{totalCount}</p>
            </div>
            {totalValue > 0 && (
              <div className="text-right">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">€</p>
                <p className="text-2xl font-bold tabular-nums">{totalValue.toFixed(0)}</p>
              </div>
            )}
          </div>

          <BarChart points={chartPoints} />

          <StatTable
            rows={tableRows}
            valueLabel={t(locale, "complaintCount")}
            periodLabel={t(locale, "periodMonth")}
            format={(n) => n.toFixed(0)}
            moreLabel={t(locale, "showMore")}
          />

          {leaderboard.length > 0 && (
            <div>
              <p className="mb-2 text-sm font-semibold">{t(locale, "complaintStatsTitle")}</p>
              <ul className="space-y-1.5">
                {leaderboard.map((s) => (
                  <li key={s.driverId ?? "none"} className="flex items-center justify-between gap-2 text-sm">
                    <span className="truncate">{s.driverName || t(locale, "noDriver")}</span>
                    <span className="shrink-0 text-muted-foreground">
                      {s.count}
                      {s.totalValue > 0 ? ` · ${s.totalValue.toFixed(0)} €` : ""}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  );
}

// Пилюли периода для вкладки «Жалобы» (лог).
function PeriodPills({
  basePath,
  period,
  locale,
}: {
  basePath: string;
  period: Period;
  locale: ReturnType<typeof resolveLocale>;
}) {
  return (
    <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
      {PERIODS.map((p) => {
        const href = p === DEFAULT_PERIOD ? basePath : `${basePath}?period=${p}`;
        const active = period === p;
        return (
          <Link replace
            key={p}
            href={href}
            scroll={false}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
              active
                ? "border-accent bg-accent text-accent-foreground"
                : "border-border bg-card text-muted-foreground"
            }`}
          >
            {t(locale, PERIOD_LABEL[p])}
          </Link>
        );
      })}
    </div>
  );
}
