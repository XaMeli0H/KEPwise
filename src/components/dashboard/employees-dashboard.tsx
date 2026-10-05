// Дашборд «Сотрудники» на ПК (спек 2026-10-05, вариант B): справа от колонки
// списка, пока никто не выбран. Только при колонке и только с xl — телефон не
// меняется. Каждый блок стримится в своём Suspense; загрузчики стартуют одной
// волной здесь, а блоки только ждут свои обещания.
import { employeeAttentionGroups, hiddenAttention } from "@/lib/dashboard/attention-server";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { loadAbsenceDaily, loadUpcomingEvents, type AbsenceDaily } from "@/lib/dashboard/absences-server";
import { upcomingLineText, type UpcomingEvent } from "@/lib/dashboard/upcoming";
import { dataSinceNote } from "@/lib/dashboard/month-label";
import { loadHeadcountTrend, type HeadcountTrend } from "@/lib/dashboard/headcount-server";
import { intlLocale } from "@/lib/i18n/datetime";
import { HOLIDAY_LABEL_KEY } from "@/lib/scheduling/holidays";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import { loadEmployeeRoster } from "@/lib/personnel/roster-view";
import type { EmployeeStatus } from "@/components/personnel/employee-search-list";
import type { SessionContext } from "@/types/database";
import { DashSlot, riseStyle, upTo } from "./block-skeleton";
import { FailedBlock } from "./failed-block";
import { DashAttentionCard, DashListCard } from "./i18n-cards";
import { DashTiles } from "./tiles";
import { DailyChart } from "./daily-chart";
import { TrendChart } from "./trend-chart";

/** Сколько графики ждут ряд «Внимания» над собой (см. upTo). */
const ROW_GRACE_MS = 250;

export async function EmployeesDashboard({
  session,
  statusFilter,
}: {
  session: SessionContext;
  statusFilter: EmployeeStatus | null;
}) {
  const locale = resolveLocale(session.profile?.locale);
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

  const tiles = [
    ...roster.summary.map((s) => {
      const pressed = statusFilter === s.status;
      return {
        label: t(locale, s.key),
        n: s.n,
        href: pressed ? "/employees" : `/employees?status=${s.status}`,
        pressed,
        tone: s.cls,
      };
    }),
    { label: t(locale, "dashTotal"), n: roster.cards.length, href: "/employees", pressed: false },
  ];

  return (
    <div data-dash className="hidden space-y-4 xl:block">
      {/* Рамки и заголовки — сразу, без ожидания данных; каскад 0/60/120 мс сверху вниз
          только при первом показе (.dash-rise). Плитки — из уже загруженного списка. */}
      <div className="dash-rise flex items-baseline justify-between gap-3" style={riseStyle(0)}>
        <h2 className="text-xl font-semibold">{t(locale, "dashEmpTitle")}</h2>
        <p className="text-sm text-muted-foreground">
          {dateText} · {session.organization?.name}
        </p>
      </div>

      {/* Провайдеру больничные закрыты (038, ст. 9 DSGVO): плитки нет, вместо неё — объяснение. */}
      {session.isPlatformAdmin && (
        <p className="dash-rise text-xs text-muted-foreground" style={riseStyle(0)}>
          {t(locale, "sickProviderBlocked")}
        </p>
      )}
      <div className="dash-rise" style={riseStyle(0)}>
        <DashTiles tiles={tiles} />
      </div>

      <div className="dash-rise grid grid-cols-5 gap-4" style={riseStyle(1)}>
        <div className="col-span-3">
          <DashSlot kind="list" title={t(locale, "attention")} icon="warn">
            <AttentionBlock groups={attention} hidden={hiddenAttention(session, "employees")} locale={locale} />
          </DashSlot>
        </div>
        <div className="col-span-2">
          <DashSlot kind="list" title={t(locale, "dashUpcomingTitle")}>
            <UpcomingBlock upcoming={upcoming} locale={locale} />
          </DashSlot>
        </div>
      </div>

      <p className="dash-rise pt-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase" style={riseStyle(2)}>
        {t(locale, "dashCharts")}
      </p>
      <div className="dash-rise grid grid-cols-2 gap-4" style={riseStyle(2)}>
        <DashSlot kind="chart" title={t(locale, "dashHeadcountTitle")}>
          <HeadcountBlock headcount={headcount} after={row1} locale={locale} />
        </DashSlot>
        <DashSlot kind="chart" title={t(locale, "dashAbsDailyTitle")}>
          <AbsenceBlock absences={absences} after={row1} locale={locale} />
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

/** Праздник — без ссылки; день рождения ведёт в карточку человека. */
async function UpcomingBlock({
  upcoming,
  locale,
}: {
  upcoming: Promise<{ events: UpcomingEvent[]; stateMissing: boolean }>;
  locale: Locale;
}) {
  const r = await settle(upcoming);
  const title = t(locale, "dashUpcomingTitle");
  if (!r.ok) return <Failed locale={locale} where="upcoming" title={title} error={r.error} />;
  return (
    <DashListCard
      title={title}
      lines={r.value.events.map((e) => ({
        text: upcomingLineText(e, locale),
        href: e.kind === "birthday" ? `/employees/${e.employeeId}` : undefined,
      }))}
      emptyText={t(locale, "dashUpcomingEmpty")}
      // Без земли праздников не знаем — говорим, почему их нет.
      note={r.value.stateMissing ? t(locale, "dashUpcomingNoState") : undefined}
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

async function AbsenceBlock({ absences, after, locale }: { absences: Promise<AbsenceDaily>; after: Promise<unknown>; locale: Locale }) {
  await after;
  const a = await settle(absences);
  const title = t(locale, "dashAbsDailyTitle");
  if (!a.ok) return <Failed locale={locale} where="absences" title={title} error={a.error} />;
  const { days, sickHidden, openSick } = a.value;
  const pick = (k: "vacation" | "sick" | "other") => days.map((d) => d[k]);
  const series = [
    { key: "vacation", label: t(locale, "vacation"), values: pick("vacation"), className: "fill-warning" },
    // Провайдер: слоя больничных нет (выборки не было) — говорим об этом под графиком.
    ...(sickHidden ? [] : [{ key: "sick", label: t(locale, "sickLeave"), values: pick("sick"), className: "fill-danger" }]),
    { key: "other", label: t(locale, "dashAbsOther"), values: pick("other"), className: "fill-muted-foreground" },
  ];
  // Выходной и праздник подписаны в подсказке: провал столбика объясним.
  const columns = days.map((d) => ({
    date: d.date,
    off: d.holiday ? t(locale, HOLIDAY_LABEL_KEY[d.holiday]) : d.offDay ? t(locale, "dashDayOff") : null,
  }));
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
