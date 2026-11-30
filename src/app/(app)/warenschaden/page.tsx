// Warenschaden — требования Auftraggeber (UHB) по потерянным и повреждённым посылкам.
// Две вкладки: рабочая очередь (ожидаемые / в поиске / закрытые) и «Итог месяца»
// (что пришло за месяц, кто платит, сколько фирма реально заплатила Auftraggeber, история).
import Link from "next/link";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { dateIn, formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { orgHolidays } from "@/lib/complaints/people-server";
import { getWarenschadenList, getWarenschadenMonths, type WarenschadenListItem } from "@/lib/warenschaden/query";
import { signWarenschadenFiles } from "@/lib/warenschaden/files-server";
import {
  WARENSCHADEN_VIEWS,
  expectedDaysLeft,
  parseWarenschadenView,
  sortWarenschaden,
  warenschadenView,
  type WarenschadenView,
} from "@/lib/warenschaden/list";
import { monthSummary, monthsHistory, type MonthSummary } from "@/lib/warenschaden/stats";
import { faultLabel, statusLabel } from "@/lib/warenschaden/labels";
import { WARENSCHADEN_FAULTS } from "@/lib/warenschaden/status";
import { monthLabel } from "@/lib/period";
import { SectionMenu } from "@/components/ui/section-menu";
import { BarChart } from "@/components/ui/bar-chart";
import { StatTable } from "@/components/ui/stat-table";
import { SearchBadge } from "@/components/warenschaden/search-badge";
import { LinkFlags } from "@/components/warenschaden/link-flags";
import { MonthPaidForm } from "@/components/warenschaden/month-paid-form";
import type { WarenschadenMonth } from "@/types/database";

const MONTHS_BACK = 12;

/** `?month=YYYY-MM`: кривое или будущее значение — текущий месяц. */
function parseMonth(raw: string | undefined, current: string): string {
  if (!raw || !/^\d{4}-\d{2}$/.test(raw)) return current;
  const m = Number(raw.slice(5, 7));
  if (m < 1 || m > 12 || raw > current) return current;
  return raw;
}

/** Последние `n` месяцев от `current` (YYYY-MM), свежий первым. Без setMonth — только счёт. */
function lastMonths(current: string, n: number): string[] {
  let y = Number(current.slice(0, 4));
  let m = Number(current.slice(5, 7));
  const out: string[] = [];
  for (let i = 0; i < n; i++) {
    out.push(`${y}-${String(m).padStart(2, "0")}`);
    m -= 1;
    if (m === 0) {
      m = 12;
      y -= 1;
    }
  }
  return out;
}

const eur = (n: number, locale: Locale) => `${formatNumber(n, locale, 2)} €`;

export default async function WarenschadenPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string; view?: string; month?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);

  const sp = await searchParams;
  const tab = sp.tab === "month" ? "month" : "list";
  const view = parseWarenschadenView(sp.view);
  const tz = session.organization.timezone;
  // «Сегодня» и месяц — по календарю фирмы: с полуночи до двух по Берлину UTC ещё вчера.
  const today = todayIn(tz);
  const currentMonth = today.slice(0, 7);
  const month = parseMonth(sp.month, currentMonth);
  const orgId = session.organization.id;
  const canEdit = canEditModule(session, "claims");
  // Правила Warenschaden — от головной организации (как vacation_week).
  const expectDays =
    session.company?.warenschaden_expect_days ?? session.organization.warenschaden_expect_days ?? 60;

  // Одна волна. strict: сбой чтения — граница ошибок, а не «В поиске ничего нет».
  const [all, monthData] = await Promise.all([
    orgHolidays(session).then(({ holidays }) =>
      getWarenschadenList(orgId, { strict: true, holidays, timeZone: tz }),
    ),
    tab === "month"
      ? getWarenschadenMonths(orgId).then(async (months) => {
          const row = months.find((m) => m.month.slice(0, 7) === month) ?? null;
          const urls = row?.file_paths.length
            ? await signWarenschadenFiles(session.organization!, row.file_paths)
            : new Map<string, string>();
          return { months, row, urls };
        })
      : Promise.resolve(null),
  ]);

  const tabCls = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h1 className="page-title">{t(locale, "uhbTitle")}</h1>
        <SectionMenu
          items={[
            ...(canEdit
              ? [
                  { label: t(locale, "uhbAdd"), href: "/warenschaden/new", icon: "plus" as const },
                  { label: t(locale, "uhbFromFiles"), href: "/warenschaden/from-files", icon: "file" as const },
                ]
              : []),
            { label: t(locale, "exportExcel"), href: `/api/warenschaden/export?month=${month}`, icon: "excel" as const },
            {
              label: t(locale, "exportPdf"),
              href: `/api/warenschaden/export?month=${month}&format=pdf`,
              icon: "pdf" as const,
            },
            {
              label: t(locale, "exportOpen"),
              href: `/api/warenschaden/export?month=${month}&format=pdf&view=1`,
              icon: "file" as const,
              newTab: true,
              fileName: t(locale, "uhbTitle"),
            },
          ]}
        />
      </div>

      <div className="flex gap-2">
        <Link replace href="/warenschaden" scroll={false} className={tabCls(tab === "list")}>
          {t(locale, "uhbTitle")}
        </Link>
        <Link replace href="/warenschaden?tab=month" scroll={false} className={tabCls(tab === "month")}>
          {t(locale, "uhbTabMonth")}
        </Link>
      </div>

      {tab === "list" ? (
        <ListTab all={all} view={view} today={today} timeZone={tz} expectDays={expectDays} locale={locale} />
      ) : (
        <MonthTab
          all={all}
          months={monthData?.months ?? []}
          row={monthData?.row ?? null}
          urls={monthData?.urls ?? new Map()}
          month={month}
          currentMonth={currentMonth}
          today={today}
          orgId={orgId}
          canEdit={canEdit}
          locale={locale}
        />
      )}
    </div>
  );
}

const VIEW_LABEL: Record<WarenschadenView, string> = {
  expected: "uhbViewExpected",
  open: "uhbViewOpen",
  closed: "uhbViewClosed",
};
const EMPTY: Record<WarenschadenView, string> = {
  expected: "uhbEmptyExpected",
  open: "uhbEmptyOpen",
  closed: "uhbEmptyClosed",
};

function ListTab({
  all,
  view,
  today,
  timeZone,
  expectDays,
  locale,
}: {
  all: WarenschadenListItem[];
  view: WarenschadenView;
  today: string;
  timeZone: string;
  expectDays: number;
  locale: Locale;
}) {
  const byView = (v: WarenschadenView) => all.filter((c) => warenschadenView(c.status) === v);
  const counts = { expected: byView("expected").length, open: byView("open").length };
  const rows = sortWarenschaden(byView(view), view);
  const viewHref = (v: WarenschadenView) => (v === "open" ? "/warenschaden" : `/warenschaden?view=${v}`);

  return (
    <>
      <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
        {WARENSCHADEN_VIEWS.map((v) => {
          const n = v === "closed" ? null : counts[v];
          return (
            <Link
              replace
              key={v}
              href={viewHref(v)}
              prefetch="auto"
              scroll={false}
              className={`shrink-0 rounded-full border px-3 py-1.5 text-sm font-medium ${
                view === v
                  ? "border-accent bg-accent text-accent-foreground"
                  : "cv-visible border-border bg-card text-muted-foreground"
              }`}
            >
              {t(locale, VIEW_LABEL[v])}
              {n ? <span className="ml-1 tabular-nums opacity-80">{n}</span> : null}
            </Link>
          );
        })}
      </div>

      {rows.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, EMPTY[view])}</p>
      ) : (
        <div className="stagger space-y-2">
          {rows.map((c) => (
            <ClaimRow key={c.id} c={c} today={today} timeZone={timeZone} expectDays={expectDays} locale={locale} />
          ))}
        </div>
      )}
    </>
  );
}

function ClaimRow({
  c,
  today,
  timeZone,
  expectDays,
  locale,
}: {
  c: WarenschadenListItem;
  today: string;
  timeZone: string;
  expectDays: number;
  locale: Locale;
}) {
  const driver = c.driverName || t(locale, "cdrvUnknown");
  // Срок «ohne Folgen» считается от дня создания по календарю фирмы, не по UTC.
  const daysLeft =
    c.status === "expected" ? expectedDaysLeft(dateIn(c.created_at, timeZone), expectDays, today) : null;
  return (
    <Link prefetch={false} href={`/warenschaden/${c.id}`} className="block rounded-2xl bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-2">
        <p className="min-w-0 truncate font-mono font-semibold">{c.parcel_number}</p>
        <SearchBadge search={c.search} locale={locale} />
      </div>
      <p className="truncate text-sm text-muted-foreground">
        {/* Schaden-Nr. есть — она; бумаги нет — «бумаги ещё нет»; бумага без номера — только сумма. */}
        {[
          c.client_claim_no ? (
            <span key="no">
              {t(locale, "uhbClaimNo")} {c.client_claim_no}
            </span>
          ) : !c.received_on ? (
            <span key="no" className="italic">
              {t(locale, "uhbNoPaperYet")}
            </span>
          ) : null,
          c.received_on || c.amount_eur !== null ? (
            <span key="sum" className="tabular-nums">
              {c.amount_eur !== null ? eur(c.amount_eur, locale) : "—"}
            </span>
          ) : null,
        ]
          .filter(Boolean)
          .flatMap((el, i) => (i ? [" · ", el] : [el]))}
      </p>
      <p className="truncate text-xs text-muted-foreground">
        {c.client_tour_no ? `${t(locale, "tour")} ${c.client_tour_no} · ` : ""}
        <span className={c.driverName ? "" : "text-warning"}>{driver}</span>
        {c.received_on ? ` · ${formatDate(c.received_on, null, locale)}` : ""}
      </p>
      <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
        <span>
          {statusLabel(c.status, locale)}
          {c.closed_at ? ` · ${formatDate(c.closed_at, timeZone, locale)}` : ""}
        </span>
        {daysLeft !== null && (
          <span className="inline-flex shrink-0 items-center whitespace-nowrap rounded-full bg-muted px-2 py-0.5 text-xs font-medium text-muted-foreground">
            {tFormat(locale, "uhbExpectedDaysLeft", { n: daysLeft })}
          </span>
        )}
        <LinkFlags noPrior={c.no_prior_complaint} priorSignature={c.prior_signature} locale={locale} />
      </div>
    </Link>
  );
}

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2 rounded-2xl bg-card p-4 shadow-sm">
      <p className="text-sm font-semibold">{title}</p>
      {children}
    </section>
  );
}

function Line({ label, value, cls = "" }: { label: string; value: string; cls?: string }) {
  return (
    <div className="flex items-center justify-between gap-2 text-sm">
      <span className="min-w-0 truncate text-muted-foreground">{label}</span>
      <span className={`shrink-0 font-medium tabular-nums ${cls}`}>{value}</span>
    </div>
  );
}

function MonthTab({
  all,
  months,
  row,
  urls,
  month,
  currentMonth,
  today,
  orgId,
  canEdit,
  locale,
}: {
  all: WarenschadenListItem[];
  months: WarenschadenMonth[];
  row: WarenschadenMonth | null;
  urls: Map<string, string>;
  month: string;
  currentMonth: string;
  today: string;
  orgId: string;
  canEdit: boolean;
  locale: Locale;
}) {
  const s = monthSummary(all, month);
  const names = new Map(all.filter((c) => c.driver_id).map((c) => [c.driver_id as string, c.driverName]));
  const history = monthsHistory(all, months, MONTHS_BACK, today);
  const asc = [...history].reverse();
  const chartPoints = asc.map((h) => ({ label: h.month.slice(5, 7), value: h.claimed }));
  const tableRows = asc
    .map((h, i) => ({
      label: monthLabel(h.month, locale),
      value: h.claimed,
      delta: i > 0 ? Math.round((h.claimed - asc[i - 1].claimed) * 100) / 100 : null,
    }))
    .reverse();
  const paid = row ? Number(row.company_paid_eur) : null;
  const diff = paid !== null ? Math.round((s.total.amount - paid) * 100) / 100 : null;

  return (
    <div className="space-y-3">
      <Block title={t(locale, "uhbMonthExpectedNow")}>
        <Line label={t(locale, "uhbViewExpected")} value={String(s.expectedCount)} />
      </Block>

      <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
        {lastMonths(currentMonth, MONTHS_BACK).map((m) => (
          <Link
            replace
            key={m}
            href={m === currentMonth ? "/warenschaden?tab=month" : `/warenschaden?tab=month&month=${m}`}
            prefetch={false}
            scroll={false}
            className={`shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
              m === month
                ? "border-accent bg-accent text-accent-foreground"
                : "cv-visible border-border bg-card text-muted-foreground"
            }`}
          >
            {monthLabel(m, locale)}
          </Link>
        ))}
      </div>

      {s.total.count === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, "uhbMonthEmpty")}</p>
      ) : (
        <MonthBlocks s={s} names={names} locale={locale} />
      )}

      <Block title={t(locale, "uhbMonthPaid")}>
        <p className="text-xs text-muted-foreground">{t(locale, "uhbMonthPaidHint")}</p>
        {row ? (
          <>
            <Line label={t(locale, "uhbMonthPaid")} value={eur(paid ?? 0, locale)} />
            {row.paid_on && <Line label={t(locale, "uhbPaidOn")} value={formatDate(row.paid_on, null, locale)} />}
            {row.note && <p className="whitespace-pre-line text-sm">{row.note}</p>}
            {row.file_paths.map((p) =>
              urls.get(p) ? (
                <a
                  key={p}
                  href={urls.get(p)}
                  target="_blank"
                  rel="noreferrer"
                  className="block text-sm font-medium text-accent underline"
                >
                  {t(locale, "uhbMonthFile")}
                </a>
              ) : null,
            )}
            {diff !== null && (
              <Line
                label={t(locale, "uhbMonthDiff")}
                value={`${formatNumber(s.total.amount, locale, 2)} − ${formatNumber(paid ?? 0, locale, 2)} = ${eur(diff, locale)}`}
              />
            )}
          </>
        ) : (
          <p className="text-sm text-muted-foreground">{t(locale, "uhbMonthPaidNone")}</p>
        )}
        {canEdit && (
          <div className="border-t border-border pt-3">
            <MonthPaidForm
              key={`${month}-${row?.updated_at ?? ""}`}
              orgId={orgId}
              month={month}
              initial={{ companyPaidEur: paid, paidOn: row?.paid_on ?? null, note: row?.note ?? "" }}
            />
          </div>
        )}
      </Block>

      <Block title={t(locale, "uhbMonthHistory")}>
        {history.every((h) => h.claimed === 0) ? (
          <p className="text-sm text-muted-foreground">{t(locale, "uhbHistoryEmpty")}</p>
        ) : (
          <>
            <BarChart points={chartPoints} format={(n) => formatNumber(n, locale, 0)} />
            <StatTable
              rows={tableRows}
              valueLabel={`${t(locale, "uhbAmount")}, €`}
              periodLabel={t(locale, "periodMonth")}
              format={(n) => formatNumber(n, locale, 2)}
              moreLabel={t(locale, "showMore")}
            />
          </>
        )}
      </Block>
    </div>
  );
}

function MonthBlocks({ s, names, locale }: { s: MonthSummary; names: Map<string, string>; locale: Locale }) {
  const STATUS = ["open", "found", "lost", "rejected"] as const;
  return (
    <>
      <Block title={t(locale, "uhbMonthTotal")}>
        <div className="flex items-end justify-between gap-2">
          <p className="text-2xl font-bold tabular-nums">{s.total.count}</p>
          <p className="text-2xl font-bold tabular-nums">{eur(s.total.amount, locale)}</p>
        </div>
        {s.stillOpenCount > 0 && (
          <p className="text-sm text-warning">{tFormat(locale, "uhbMonthStillOpen", { n: s.stillOpenCount })}</p>
        )}
      </Block>

      <Block title={t(locale, "uhbMonthByStatus")}>
        {STATUS.map((k) => (
          <Line
            key={k}
            label={statusLabel(k, locale)}
            value={`${s.byStatus[k].count} · ${eur(s.byStatus[k].amount, locale)}`}
          />
        ))}
      </Block>

      <Block title={t(locale, "uhbMonthNoPrior")}>
        <Line
          label={t(locale, "uhbNoPrior")}
          value={`${s.noPrior.count} · ${eur(s.noPrior.amount, locale)}`}
          cls={s.noPrior.count > 0 ? "text-danger" : ""}
        />
      </Block>

      <Block title={t(locale, "uhbMonthShares")}>
        <Line label={t(locale, "uhbMonthCompany")} value={eur(s.company, locale)} />
        <Line label={t(locale, "uhbMonthDriver")} value={eur(s.driver, locale)} />
      </Block>

      <Block title={t(locale, "uhbMonthByDriver")}>
        <ul className="divide-y divide-border">
          {s.byDriver.map((d) => {
            const faults = WARENSCHADEN_FAULTS.filter((f) => d.byFault[f] > 0);
            return (
              <li key={d.driverId ?? "none"} className="space-y-0.5 py-2 first:pt-0 last:pb-0">
                <div className="flex items-center justify-between gap-2 text-sm">
                  <span className="min-w-0 truncate font-medium">
                    {(d.driverId && names.get(d.driverId)) || t(locale, "cdrvUnknown")}
                  </span>
                  <span className="shrink-0 tabular-nums text-muted-foreground">
                    {d.count} · {eur(d.amount, locale)}
                  </span>
                </div>
                <p className="text-xs tabular-nums text-muted-foreground">
                  {t(locale, "uhbMonthCompany")} {eur(d.company, locale)} · {t(locale, "uhbDriverShare")}{" "}
                  {eur(d.driver, locale)}
                  {faults.map((f) => ` · ${faultLabel(f, locale)} ${eur(d.byFault[f], locale)}`).join("")}
                </p>
              </li>
            );
          })}
        </ul>
      </Block>

      <Block title={t(locale, "uhbMonthByTour")}>
        {s.byTour.map((x) => (
          <Line
            key={x.tour || "none"}
            label={x.tour ? `${t(locale, "tour")} ${x.tour}` : t(locale, "uhbNoTour")}
            value={`${x.count} · ${eur(x.amount, locale)}`}
          />
        ))}
      </Block>
    </>
  );
}
