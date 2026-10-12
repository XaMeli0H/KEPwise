// «Численность персонала» (Personalbestand) — отчёт на экране и его файл.
//
// До 12.10 здесь был только экран выбора выгрузки (спек 03.10, раздел A): числа
// человек видел лишь в скачанном файле. Теперь (решение владельца 12.10, образец —
// /fleet/usage) тот же лист стоит на экране по одному году: переключатель года,
// столбики Vollzeit + Teilzeit, таблица из десяти строк и примечания файла. Выбор
// файла (с года, по год, язык, формат) — блоком «Скачать файл» под таблицей; он
// начинает с года, который на экране.
//
// Гард — тот же, что у маршрута (`chooseExportReader`): право «Кадры» (хватает
// просмотра) ИЛИ право «Отчёты». Наблюдателю провайдера без сессии поддержки экран
// не прячем, а объясняем (чтение идёт сервисным ключом — его граница и есть этот
// гард, отдельной ветки для наблюдателя нет). Фирма, где ни у кого нет даты начала,
// получает объяснение, а не пустую таблицу; локация без единого сотрудника — своё
// «пока нет сотрудников» (/qa 08.10, E4). Просмотр в журнал выгрузок не пишется —
// туда попадает только скачивание.
import Link from "next/link";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { getSessionContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { chooseExportReader, exportOrgIds, isObserverWithoutSupport } from "@/lib/auth/report-access";
import { LOCALE_LABELS, LOCALES, resolveLocale, t, tFormat, type Locale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { AppIcon } from "@/components/ui/app-icon";
import { FocusScreen } from "@/components/ui/focus-screen";
import { TrendChart } from "@/components/dashboard/trend-chart";
import { HeadcountExportForm } from "@/components/reports/headcount-export-form";
import { HeadcountTable } from "@/components/reports/headcount-table";
import { headcountFirstStart, headcountHasEmployees, loadHeadcountEmployees } from "@/lib/reports/headcount/load-server";
import { buildHeadcount } from "@/lib/reports/headcount/model";
import { headcountEmptyKey, headcountLocations, headcountScope } from "@/lib/reports/headcount/scope";
import { headcountNowIndex, headcountYearMonths, headcountYears, resolveHeadcountYear } from "@/lib/reports/headcount/screen";
import { headcountNotes, monthNames } from "@/lib/reports/headcount/sheet";
import { firmHasManyLocations } from "@/lib/reports/firm-locations-server";
import type { SessionContext } from "@/types/database";

export default async function HeadcountPage({ searchParams }: { searchParams: Promise<{ year?: string }> }) {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  if (!session.organization) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const title = t(locale, "rptHeadcountExport");

  if (isObserverWithoutSupport(session)) {
    return (
      <FocusScreen title={title}>
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {t(locale, "rptSupportOnly")}
        </p>
      </FocusScreen>
    );
  }
  const reader = chooseExportReader(session, "hr");
  if (reader === "forbidden") redirect(homePath(session));

  const today = todayIn(session.organization.timezone);
  // Та же область, что у выгрузки (beginReportExport с allScope): локация — только она
  // (решение 6), «Все локации» — депо из сессии по тому же праву.
  // «Есть ли люди вообще» — в той же волне, одна строка (/qa 08.10, E4): пустой
  // локации нечего «вносить в карточке», ей нужен свой текст.
  const orgIds = exportOrgIds(session, "hr", reader);
  const [firstStart, hasEmployees, manyLocations, sp] = await Promise.all([
    headcountFirstStart(orgIds),
    headcountHasEmployees(orgIds),
    firmHasManyLocations(session),
    searchParams,
  ]);
  // Подсказка области (в т.ч. «все твои локации вместе: вверху «Все локации»») —
  // и на пустом экране: людей может не быть только здесь.
  const scope = headcountScope(session, manyLocations);
  const hint = t(locale, scope.hintKey);
  const emptyKey = headcountEmptyKey(firstStart, hasEmployees);

  if (!firstStart) {
    return (
      <FocusScreen title={title} subtitle={hint}>
        <p className="rounded-2xl border border-border bg-card px-4 py-3 text-sm text-muted-foreground">
          {t(locale, emptyKey ?? "rptHeadcountEmpty")}
        </p>
      </FocusScreen>
    );
  }

  // Годы — с первого приёма фирмы (раньше всё «x»), но не дальше 15 лет назад.
  const years = headcountYears(firstStart, today);
  const year = resolveHeadcountYear(sp.year, years);
  const prev = years.includes(year - 1) ? year - 1 : null;
  const next = years.includes(year + 1) ? year + 1 : null;
  const arrow = "inline-flex min-h-11 min-w-11 items-center justify-center rounded-lg hover:bg-muted";

  return (
    <FocusScreen title={title} subtitle={hint}>
      <nav className="flex items-center justify-between gap-2 rounded-xl bg-card p-1 shadow-sm" aria-label={String(year)}>
        {prev ? (
          <Link replace href={`/reports/headcount?year=${prev}`} aria-label={t(locale, "prevYear")} className={arrow}>
            <AppIcon name="chevron" className="size-5 rotate-90" />
          </Link>
        ) : (
          <span className="min-h-11 min-w-11" aria-hidden="true" />
        )}
        <span className="text-sm font-semibold tabular-nums">{year}</span>
        {next ? (
          <Link replace href={`/reports/headcount?year=${next}`} aria-label={t(locale, "nextYear")} className={arrow}>
            <AppIcon name="chevron" className="size-5 -rotate-90" />
          </Link>
        ) : (
          <span className="min-h-11 min-w-11" aria-hidden="true" />
        )}
      </nav>

      <Suspense key={year} fallback={<ReportSkeleton />}>
        <YearSection session={session} orgIds={orgIds} year={year} today={today} depotNote={scope.depotNote} locale={locale} />
      </Suspense>

      {/* Файл — то, что на экране: выбор начинается с показанного года (key — чтобы
          смена года сбрасывала выбор), а диапазон лет человек расширяет сам. */}
      <details className="rounded-2xl bg-card p-4 shadow-sm">
        <summary className="cursor-pointer text-sm font-semibold">{t(locale, "rptHcDownloadBlock")}</summary>
        <div className="mt-4">
          <HeadcountExportForm
            key={year}
            inline
            years={years}
            initialFrom={year}
            initialTo={year}
            languages={LOCALES.map((l) => ({ value: l, label: LOCALE_LABELS[l] }))}
          />
        </div>
      </details>
    </FocusScreen>
  );
}

async function YearSection({
  session,
  orgIds,
  year,
  today,
  depotNote,
  locale,
}: {
  session: SessionContext;
  orgIds: string[];
  year: number;
  today: string;
  depotNote: boolean;
  locale: Locale;
}) {
  const employees = await loadHeadcountEmployees(orgIds, session.organization!.timezone);
  const report = buildHeadcount(employees, year, year, today);
  const data = report.years[0];
  const labels = {
    t: (key: string) => t(locale, key),
    tf: (key: string, vars: Record<string, string | number>) => tFormat(locale, key, vars),
    locale,
  };
  // Те же примечания, что в файле, — посчитаны для года на экране.
  const notes = headcountNotes(report, labels, {
    depot: depotNote,
    locations: headcountLocations(session, orgIds, t(locale, "depotHead")),
  });
  // Первый приём ещё впереди, но в этом же месяце: модель считает текущий месяц «на
  // сегодня» и честно даёт 0 (так же в файле). На графике это были бы пустые оси с
  // «сейчас 0» — отдаём пустые месяцы, и график говорит словами (/qa 12.10).
  const notStarted = report.firstStart !== null && report.firstStart > today;
  const value = (row: "fullTime" | "partTime") =>
    data.months.map((m) => (notStarted || m === null || m === "x" ? null : m[row]));
  // Справа — число последнего посчитанного месяца: «сейчас» в текущем году,
  // название месяца (декабрь) — в прошлом: «сейчас» там было бы неправдой.
  const nowIndex = notStarted ? null : headcountNowIndex(data);
  const isCurrentYear = today.startsWith(`${year}-`);

  return (
    <>
      {/* Люди без даты приёма не посчитаны нигде — это говорим до чисел, а не
          последней строкой примечаний: после импорта «сейчас 3» при списке на 60
          иначе читается как ошибка программы (прогулка по спеку 12.10). */}
      {report.notes.noStartDate > 0 && (
        <p className="rounded-2xl border border-warning/40 bg-warning/10 px-4 py-3 text-sm">
          <AppIcon name="warn" className="mr-1 inline size-4 -translate-y-px" />
          {tFormat(locale, "rptHcNoteNoStart", { n: report.notes.noStartDate })}
          {/* Куда идти: частичный случай раньше пути не называл (/qa 12.10). */}
          <span className="mt-1 block text-xs text-muted-foreground">{t(locale, "rptHcNoStartHint")}</span>
        </p>
      )}
      <TrendChart
        title={`${t(locale, "rptHeadcountExport")} · ${year}`}
        months={headcountYearMonths(year, today)}
        series={[
          { key: "fullTime", label: t(locale, "rptHcFullTime"), values: value("fullTime"), className: "fill-accent" },
          { key: "partTime", label: t(locale, "rptHcPartTime"), values: value("partTime"), className: "fill-warning" },
        ]}
        stacked
        nowLabel={isCurrentYear || nowIndex === null ? t(locale, "dashNow") : monthNames(locale)[nowIndex]}
        nowIndex={nowIndex ?? undefined}
        unit={t(locale, "dashUnitPeople")}
        totalLabel={t(locale, "dashTotal")}
        emptyText={t(locale, "rptHcChartEmpty")}
        locale={locale}
      />
      <HeadcountTable year={data} locale={locale} />
      <ul className="space-y-1 px-1 text-xs leading-snug text-muted-foreground">
        {notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </>
  );
}

function ReportSkeleton() {
  return (
    <div className="space-y-3" aria-busy="true" data-kw-loading="part">
      <div className="h-48 animate-pulse rounded-2xl bg-muted/40" />
      <div className="h-80 animate-pulse rounded-2xl bg-muted/40" />
    </div>
  );
}
