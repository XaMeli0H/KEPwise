// Дашборд «Сотрудники» на ПК (спек 2026-10-05, вариант B): справа от колонки
// списка, пока никто не выбран. Только при колонке и только с xl — телефон не
// меняется. Каждый блок стримится в своём Suspense; загрузчики стартуют одной
// волной здесь, а блоки только ждут свои обещания.
import { Suspense } from "react";
import { employeeAttentionGroups } from "@/lib/dashboard/attention-server";
import type { AttentionGroup } from "@/lib/dashboard/attention";
import { loadAbsenceTrend, loadWeekAbsences, type AbsenceTrend } from "@/lib/dashboard/absences-server";
import type { WeekLine } from "@/lib/dashboard/absences";
import { loadHeadcountTrend, type HeadcountTrend } from "@/lib/dashboard/headcount-server";
import { formatWeekdayDay, intlLocale } from "@/lib/i18n/datetime";
import { t, tFormat, resolveLocale, type Locale } from "@/lib/i18n/messages";
import { loadEmployeeRoster } from "@/lib/personnel/roster-view";
import { dayShort } from "@/lib/tourenplanung/format";
import type { EmployeeStatus } from "@/components/personnel/employee-search-list";
import type { SessionContext } from "@/types/database";
import { BlockSkeleton } from "./block-skeleton";
import { DashAttentionCard, DashListCard } from "./i18n-cards";
import { DashTiles } from "./tiles";
import { TrendChart } from "./trend-chart";

/** Подпись вида отсутствия в строке недели — те же ключи, что в истории карточки. */
const KIND_KEY: Record<WeekLine["kind"], string> = {
  vacation: "vacation",
  unpaid: "unpaid",
  other: "otherLeave",
  sick: "sickLeave",
  birthday: "birthday",
};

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
  const absences = loadAbsenceTrend(session);
  const week = loadWeekAbsences(session);
  const roster = await loadEmployeeRoster(session);
  const attention = employeeAttentionGroups(session, roster);
  // Обещания ждут блоки ниже; отказ, не дождавшийся блока, не должен стать «необработанным».
  for (const p of [headcount, absences, week, attention]) p.catch(() => {});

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
      <div className="flex items-baseline justify-between gap-3">
        <h2 className="text-xl font-semibold">{t(locale, "dashEmpTitle")}</h2>
        <p className="text-sm text-muted-foreground">
          {dateText} · {session.organization?.name}
        </p>
      </div>

      {/* Провайдеру больничные закрыты (038, ст. 9 DSGVO): плитки нет, вместо неё — объяснение. */}
      {session.isPlatformAdmin && <p className="text-xs text-muted-foreground">{t(locale, "sickProviderBlocked")}</p>}
      <DashTiles tiles={tiles} />

      <div className="grid grid-cols-5 gap-4">
        <div className="col-span-3">
          <Suspense fallback={<BlockSkeleton h="h-40" />}>
            <AttentionBlock groups={attention} locale={locale} />
          </Suspense>
        </div>
        <div className="col-span-2">
          <Suspense fallback={<BlockSkeleton h="h-40" />}>
            <WeekBlock lines={week} locale={locale} />
          </Suspense>
        </div>
      </div>

      <p className="pt-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{t(locale, "dashTrends")}</p>
      <div className="grid grid-cols-2 gap-4">
        <Suspense fallback={<BlockSkeleton h="h-60" />}>
          <HeadcountBlock headcount={headcount} locale={locale} />
        </Suspense>
        <Suspense fallback={<BlockSkeleton h="h-60" />}>
          <AbsenceBlock absences={absences} headcount={headcount} locale={locale} />
        </Suspense>
      </div>
    </div>
  );
}

/** Отказ одного блока не роняет страницу: на его месте — короткая строка. */
function Failed({ locale, where, error }: { locale: Locale; where: string; error: unknown }) {
  console.error(`[employees-dashboard] ${where}`, error);
  return (
    <section className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(locale, "dashBlockFailed")}</section>
  );
}

async function settle<T>(p: Promise<T>): Promise<{ ok: true; value: T } | { ok: false; error: unknown }> {
  try {
    return { ok: true, value: await p };
  } catch (error) {
    return { ok: false, error };
  }
}

async function AttentionBlock({ groups, locale }: { groups: Promise<AttentionGroup[]>; locale: Locale }) {
  const r = await settle(groups);
  if (!r.ok) return <Failed locale={locale} where="attention" error={r.error} />;
  return <DashAttentionCard title={t(locale, "attention")} groups={r.value} okText={t(locale, "dashAllOk")} />;
}

/** «пн» → «Пн», «Mo.» → «Mo»: начало строки, точка сокращения лишняя. */
function cap(s: string, locale: Locale): string {
  const v = s.replace(/\.$/, "");
  return v.charAt(0).toLocaleUpperCase(intlLocale(locale)) + v.slice(1);
}

/** «Пн–Ср · Ciobotaru · Отпуск»; день рождения — «Чт · Plesca · 🎂 День рождения». */
function weekLineText(l: WeekLine, locale: Locale): string {
  const a = cap(dayShort(l.from, locale), locale);
  const b = cap(dayShort(l.to, locale), locale);
  // Окно — 8 дней: начало и конец могут прийтись на один день недели — тогда с числами («Пн 5–Пн 12»).
  const days =
    l.from === l.to
      ? a
      : a === b
        ? `${cap(formatWeekdayDay(l.from, locale), locale)}–${cap(formatWeekdayDay(l.to, locale), locale)}`
        : `${a}–${b}`;
  const kind = t(locale, KIND_KEY[l.kind]);
  return `${days} · ${l.name} · ${l.kind === "birthday" ? `🎂 ${kind}` : kind}`;
}

async function WeekBlock({ lines, locale }: { lines: Promise<WeekLine[]>; locale: Locale }) {
  const r = await settle(lines);
  if (!r.ok) return <Failed locale={locale} where="week" error={r.error} />;
  return (
    <DashListCard
      title={t(locale, "dashWeekTitle")}
      lines={r.value.map((l) => ({ text: weekLineText(l, locale), href: `/employees/${l.employeeId}` }))}
      emptyText={t(locale, "dashWeekEmpty")}
    />
  );
}

/** «03.2026» — месяц начала данных, без падежей. */
function monthNumeric(month: string, locale: Locale): string {
  const [y, m] = month.split("-").map(Number);
  return new Intl.DateTimeFormat(intlLocale(locale), { month: "2-digit", year: "numeric", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, 1)),
  );
}

async function HeadcountBlock({ headcount, locale }: { headcount: Promise<HeadcountTrend>; locale: Locale }) {
  const r = await settle(headcount);
  if (!r.ok) return <Failed locale={locale} where="headcount" error={r.error} />;
  const { months, values, dataStart } = r.value;
  // Численность — по списку программы, не по договору (спек): говорим, где число по договору.
  const notes = [t(locale, "dashCurrentStaff"), t(locale, "dashHeadcountBasis")];
  // Фирма моложе окна: месяцы до первой карточки пустые, и это надо сказать словами.
  if (dataStart && dataStart > months[0].month) notes.push(tFormat(locale, "dashDataSince", { month: monthNumeric(dataStart, locale) }));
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
  headcount,
  locale,
}: {
  absences: Promise<AbsenceTrend>;
  headcount: Promise<HeadcountTrend>;
  locale: Locale;
}) {
  const [a, h] = await Promise.all([settle(absences), settle(headcount)]);
  if (!a.ok) return <Failed locale={locale} where="absences" error={a.error} />;
  const { months, vacation, sick, other } = a.value;
  // Начало данных — то же, что у численности: до первой карточки месяц пустой, а не «0».
  const dataStart = h.ok ? h.value.dataStart : null;
  const clip = (vs: number[]) => vs.map((v, i) => (dataStart !== null && months[i].month < dataStart ? null : v));
  const series = [
    { key: "vacation", label: t(locale, "vacation"), values: clip(vacation), className: "fill-warning" },
    ...(sick ? [{ key: "sick", label: t(locale, "sickLeave"), values: clip(sick), className: "fill-danger" }] : []),
    { key: "other", label: t(locale, "dashAbsOther"), values: clip(other), className: "fill-muted-foreground" },
  ];
  const notes = [t(locale, "dashWorkdays"), t(locale, "dashCurrentStaff")];
  // Провайдер: слоя больничных нет (загрузчик отдаёт null) — говорим об этом под графиком.
  if (sick === null) notes.push(t(locale, "dashSickHidden"));
  return (
    <TrendChart
      title={t(locale, "dashAbsenceTitle")}
      months={months}
      series={series}
      stacked
      nowLabel={t(locale, "dashNow")}
      unit={t(locale, "dashUnitWorkdays")}
      totalLabel={t(locale, "dashSumTotal")}
      footnote={notes.join(" · ")}
      locale={locale}
    />
  );
}
