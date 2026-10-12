// Дашборд «Сотрудники» на ПК (спек 2026-10-05, вариант B): справа от колонки
// списка, пока никто не выбран. Без `always` — только при колонке и только с xl,
// телефон не меняется. С `always` (кнопка дашборда, `?dash=1`, спек 2026-10-12) — тот
// же дашборд виден на любой ширине: ниже xl блоки идут одной колонкой. Каждый блок стримится в своём Suspense; загрузчики стартуют одной
// волной здесь, а блоки только ждут свои обещания.
//
// «Все локации» (07.10): всё — по депо списка (загрузчики читают scopeOrgIds):
// плитки держат `?loc=` и считают по срезу локации, график отсутствий — праздник
// по земле депо человека (не во всех депо — с их именами), численность — сумма
// депо, день рождения ведёт в депо человека через `/locations/open` (DashLink).
import { employeeAttentionGroups, hiddenAttention } from "@/lib/dashboard/attention-server";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { loadAbsenceDaily, loadUpcomingEvents, type AbsenceDaily, type UpcomingResult } from "@/lib/dashboard/absences-server";
import { upcomingLineHref, upcomingLineText } from "@/lib/dashboard/upcoming";
import type { AbsenceDay } from "@/lib/dashboard/absences";
import { depotLabel } from "@/lib/auth/active-org";
import { isAllScope, companyViewLabel } from "@/lib/auth/scope";
import { dataSinceNote } from "@/lib/dashboard/month-label";
import { loadHeadcountTrend, type HeadcountTrend } from "@/lib/dashboard/headcount-server";
import { intlLocale } from "@/lib/i18n/datetime";
import { HOLIDAY_LABEL_KEY } from "@/lib/scheduling/holidays";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import { employeesDashTiles, loadEmployeeRoster } from "@/lib/personnel/roster-view";
import type { EmployeeStatus } from "@/components/personnel/employee-search-list";
import type { SessionContext } from "@/types/database";
import { DashSlot, ONE_COL_2, ONE_COL_5, riseStyle, upTo } from "./block-skeleton";
import { FailedBlock } from "./failed-block";
import { DashAttentionCard, DashListCard } from "./i18n-cards";
import { DashTiles } from "./tiles";
import { chartDayColumn, DailyChart } from "./daily-chart";
import { LocChipHint } from "./loc-chip-hint";
import { TrendChart } from "./trend-chart";

/** Сколько графики ждут ряд «Внимания» над собой (см. upTo). */
const ROW_GRACE_MS = 250;

export async function EmployeesDashboard({
  session,
  statusFilter,
  locFilter = null,
  always = false,
}: {
  session: SessionContext;
  statusFilter: EmployeeStatus | null;
  /**
   * Открыт кнопкой дашборда (`?dash=1`): виден на любой ширине, ниже xl — одной колонкой,
   * плитки ведут в список переходом с историей («назад» возвращает на дашборд).
   */
  always?: boolean;
  /** «Все локации»: выбранное депо (`?loc=`) — срез плиток и вторая ось их адресов. */
  locFilter?: string | null;
}) {
  const locale = resolveLocale(session.profile?.locale);
  const all = isAllScope(session);
  const headLabel = t(locale, "depotHead");
  const depotNames = new Map(session.depots.map((d) => [d.id, depotLabel(d, headLabel)]));
  // Имя депо — только в общем режиме: в одной локации строки прежние.
  const depotName = all ? (orgId: string) => depotNames.get(orgId) ?? "" : undefined;
  // Одна волна: все загрузчики стартуют до первого await (cache() делит их со
  // страницей и колонкой — список уже загружен страницей).
  const headcount = loadHeadcountTrend(session);
  const absences = loadAbsenceDaily(session);
  const upcoming = loadUpcomingEvents(session);
  const roster = await loadEmployeeRoster(session);
  const attention = employeeAttentionGroups(session, roster);
  // Обещания ждут блоки ниже; отказ, не дождавшийся блока, не должен стать «необработанным».
  for (const p of [headcount, absences, upcoming, attention]) p.catch(() => {});
  // Графики ждут ряд над собой, но не дольше ROW_GRACE_MS (upTo): обычно всё
  // приходит почти вместе, и рост «Внимания» не сдвигает уже показанные графики;
  // долгое «Внимание» (лента движка) их не держит. Сам ряд «Внимания» не ждёт никого.
  const row1 = upTo(Promise.allSettled([attention, upcoming]), ROW_GRACE_MS);

  const today = roster.orgToday;
  const dateText = new Intl.DateTimeFormat(intlLocale(locale), {
    weekday: "short",
    day: "numeric",
    month: "long",
    timeZone: "UTC",
  }).format(new Date(`${today}T12:00:00Z`));

  const tiles = employeesDashTiles(
    roster,
    { status: statusFilter, loc: locFilter },
    { label: (key) => t(locale, key), total: t(locale, "dashTotal") },
  );

  return (
    <div data-dash={always ? "always" : true} className={always ? "space-y-4" : "hidden space-y-4 xl:block"}>
      {/* Рамки и заголовки — сразу, без ожидания данных; каскад 0/60/120 мс сверху вниз
          только при первом показе (.dash-rise). Плитки — из уже загруженного списка. */}
      <div className={`dash-rise flex items-baseline justify-between ${always ? "flex-wrap gap-x-3 gap-y-1" : "gap-3"}`} style={riseStyle(0)}>
        <h2 className="text-xl font-semibold">{t(locale, "dashEmpTitle")}</h2>
        <p className="text-sm text-muted-foreground">
          {dateText} · {all ? companyViewLabel(session, t(locale, "depotHead"), t(locale, "allLocTitle")) : session.organization?.name}
        </p>
      </div>

      {/* Провайдеру больничные закрыты (038, ст. 9 DSGVO): плитки нет, вместо неё — объяснение. */}
      {session.isPlatformAdmin && (
        <p className="dash-rise text-xs text-muted-foreground" style={riseStyle(0)}>
          {t(locale, "sickProviderBlocked")}
        </p>
      )}
      <div className="dash-rise" style={riseStyle(0)}>
        <DashTiles tiles={tiles} push={always} />
      </div>
      <LocChipHint all={all} loc={locFilter} section="employees" locale={locale} style={riseStyle(0)} />

      <div className={`dash-rise grid gap-4 ${always ? ONE_COL_5 : "grid-cols-5"}`} style={riseStyle(1)}>
        <div className={always ? "xl:col-span-3" : "col-span-3"}>
          <DashSlot kind="list" title={t(locale, "attention")} icon="warn">
            <AttentionBlock groups={attention} hidden={hiddenAttention(session, "employees")} locale={locale} />
          </DashSlot>
        </div>
        <div className={always ? "xl:col-span-2" : "col-span-2"}>
          <DashSlot kind="list" title={t(locale, "dashUpcomingTitle")}>
            <UpcomingBlock upcoming={upcoming} all={all} depotName={depotName} locale={locale} />
          </DashSlot>
        </div>
      </div>

      <p className="dash-rise pt-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase" style={riseStyle(2)}>
        {t(locale, "dashCharts")}
      </p>
      <div className={`dash-rise grid gap-4 ${always ? ONE_COL_2 : "grid-cols-2"}`} style={riseStyle(2)}>
        <DashSlot kind="chart" title={t(locale, "dashHeadcountTitle")}>
          <HeadcountBlock headcount={headcount} after={row1} locale={locale} />
        </DashSlot>
        <DashSlot kind="chart" title={t(locale, "dashAbsDailyTitle")}>
          <AbsenceBlock absences={absences} after={row1} depotName={depotName} locale={locale} />
        </DashSlot>
      </div>
    </div>
  );
}

/** Отказ одного блока не роняет страницу: на его месте — его заголовок и короткая строка. */
function Failed({ locale, where, title, error }: { locale: Locale; where: string; title: string; error: unknown }) {
  console.error(`[employees-dashboard] ${where}`, error);
  return <FailedBlock title={title} text={t(locale, "dashBlockFailed")} />;
}

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error };
  }
}

async function AttentionBlock({
  groups,
  hidden,
  locale,
}: {
  groups: Promise<AttentionGroup[]>;
  /** Подписи групп, скрытых правами зрителя (hiddenAttention). */
  hidden: string[];
  locale: Locale;
}) {
  const r = await settle(groups);
  if (!r.ok) return <Failed locale={locale} where="attention" title={t(locale, "attention")} error={r.error} />;
  return (
    <DashAttentionCard
      title={t(locale, "attention")}
      groups={r.value}
      okText={t(locale, "dashAllOk")}
      hiddenText={hidden.length ? tFormat(locale, "dashHiddenByRights", { list: hidden.join(", ") }) : undefined}
    />
  );
}

/**
 * Праздник — без ссылки; день рождения ведёт в карточку человека, а в «Все
 * локации» — в его депо (`/locations/open`, обычной `<a>` в ListCard/DashLink).
 */
async function UpcomingBlock({
  upcoming,
  all,
  depotName,
  locale,
}: {
  upcoming: Promise<UpcomingResult>;
  all: boolean;
  /** «Все локации»: имя депо у дня рождения и у праздника не во всех депо. */
  depotName?: (orgId: string) => string;
  locale: Locale;
}) {
  const r = await settle(upcoming);
  const title = t(locale, "dashUpcomingTitle");
  if (!r.ok) return <Failed locale={locale} where="upcoming" title={title} error={r.error} />;
  const { events, stateMissing, missingOrgs } = r.value;
  // Без земли праздников не знаем — говорим, почему их нет; у части депо — каких.
  const note = stateMissing
    ? t(locale, "dashUpcomingNoState")
    : missingOrgs.length && depotName
      ? tFormat(locale, "allLocUpcomingNoState", { list: missingOrgs.map(depotName).join(", ") })
      : undefined;
  return (
    <DashListCard
      title={title}
      lines={events.map((e) => ({ text: upcomingLineText(e, locale, depotName), href: upcomingLineHref(e, all) }))}
      emptyText={t(locale, "dashUpcomingEmpty")}
      note={note}
    />
  );
}

/** `after` — ряд «Внимания» над графиком, ограниченный upTo (не отказывает). */
async function HeadcountBlock({ headcount, after, locale }: { headcount: Promise<HeadcountTrend>; after: Promise<unknown>; locale: Locale }) {
  await after;
  const r = await settle(headcount);
  if (!r.ok) return <Failed locale={locale} where="headcount" title={t(locale, "dashHeadcountTitle")} error={r.error} />;
  const { months, values, dataStart } = r.value;
  // Численность — по списку программы, не по договору (спек): говорим, где число по договору.
  const notes = [t(locale, "dashCurrentStaff"), t(locale, "dashHeadcountBasis")];
  // Фирма моложе окна: месяцы до первой карточки пустые, и это надо сказать словами.
  const since = dataSinceNote(dataStart, months[0].month, locale);
  if (since) notes.push(since);
  return (
    <TrendChart
      title={t(locale, "dashHeadcountTitle")}
      months={months}
      series={[{ key: "headcount", label: t(locale, "dashHeadcountTitle"), values, className: "fill-accent" }]}
      nowLabel={t(locale, "dashNow")}
      unit={t(locale, "dashUnitPeople")}
      footnote={notes.join(" · ")}
      locale={locale}
    />
  );
}

async function AbsenceBlock({
  absences,
  after,
  depotName,
  locale,
}: {
  absences: Promise<AbsenceDaily>;
  after: Promise<unknown>;
  /** «Все локации»: имя депо для праздника не во всех депо (holidayOrgs). */
  depotName?: (orgId: string) => string;
  locale: Locale;
}) {
  await after;
  const a = await settle(absences);
  const title = t(locale, "dashAbsDailyTitle");
  if (!a.ok) return <Failed locale={locale} where="absences" title={title} error={a.error} />;
  const { days, sickHidden, openSick } = a.value;
  const pick = (k: "vacation" | "sick" | "other") => days.map((d) => d[k]);
  const series = [
    { key: "vacation", label: t(locale, "vacation"), values: pick("vacation"), className: "fill-warning-vivid" },
    // Провайдер: слоя больничных нет (выборки не было) — говорим об этом под графиком.
    ...(sickHidden ? [] : [{ key: "sick", label: t(locale, "sickLeave"), values: pick("sick"), className: "fill-danger-vivid" }]),
    { key: "other", label: t(locale, "dashAbsOther"), values: pick("other"), className: "fill-muted-foreground" },
  ];
  // Выходной и праздник подписаны в подсказке: провал столбика объясним. Праздник
  // не во всех депо («Все локации») — с их именами: «Fronleichnam · Süd».
  const holidayText = (d: AbsenceDay) =>
    [t(locale, HOLIDAY_LABEL_KEY[d.holiday!]), ...(d.holidayOrgs ?? []).map((o) => depotName?.(o) ?? "")].filter(Boolean).join(" · ");
  // Полоса — только у дня, нерабочего везде; праздник части локаций — в подсказке (08.10).
  const columns = days.map((d) => chartDayColumn(d, d.holiday ? holidayText(d) : null, t(locale, "dashDayOff")));
  const notes = [t(locale, "dashCurrentStaff")];
  if (sickHidden) notes.push(t(locale, "dashSickHidden"));
  else if (openSick) notes.push(t(locale, "dashOpenSickNote"));
  return (
    <DailyChart
      title={title}
      days={columns}
      series={series}
      nowLabel={t(locale, "dashNow")}
      totalTemplate={`${t(locale, "dashSumTotal")} {count} ${t(locale, "dashUnitPeople")}`}
      footnote={notes.join(" · ")}
      locale={locale}
    />
  );
}
