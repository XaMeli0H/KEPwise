// Экран «Аналитика» (спек § 7, экран 3): период → кто вне своей группы → почему.
//
// Первый вопрос экрана (§ 8) — «кто вне группы», поэтому полосы медиан стоят выше
// «Динамики» и «Станций», а раскрытие полосы сразу показывает машины с их расходом.
//
// ЭКРАН НИЧЕГО НЕ ПИШЕТ (решение 26): находки считает сервер по событиям (загрузка файла,
// цена, привязка, пробег, закрытие месяца). Здесь только чтение — поэтому экран работает целиком
// и у права «просмотр», и у организации в режиме чтения.
//
// Цифры — ПО ВСЕЙ КОМПАНИИ (230, решение владельца 2): топливо одно на фирму, и экран
// одинаков из любой локации. Фильтра «площадка» нет; группа сравнения при этом режется
// локацией машины (решение 46) — у машины другого депо подписано, где она стоит. Об охвате
// написано прямо на экране, чтобы число не приняли за цифру одного депо.
//
// Нет периода сравнения — дельты НЕТ вовсе (решение 56): «−100 %» на пустом периоде —
// это ложь, а не наблюдение. Вместо дельты стоит строка с действием.
//
// Блок «почему сравнивать не с чем» (решение 53) обязателен: без него молчание правил
// читается как «отклонений нет», хотя сравнивать ещё не с кем.
import Link from "next/link";
import { ACTION_ROW, actionChipClasses } from "@/components/ui/action-chip";
import { redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatDate, formatNumber, todayIn } from "@/lib/i18n/datetime";
import { consumptionTrend } from "@/lib/fuel/calc";
import { nextPeriod, periodFromSearch, previousPeriod, resolvePeriod, type PeriodPreset } from "@/lib/fuel-audit/period";
import {
  analyticsHref,
  comparisonPeriod,
  getAnalytics,
  parseCompare,
  parseGroupTab,
  GROUP_TABS,
  type CompareMode,
  type GroupTab,
} from "@/lib/fuel-audit/analytics-query";
import { ODOMETER_WALKAROUND_HREF } from "@/lib/fuel-audit/readiness";
import { DetailsKeeper } from "@/components/layout/details-keeper";
import { ScrollKeeper } from "@/components/layout/scroll-keeper";
import { AnalyticsGroups } from "@/components/fuel-audit/analytics-groups";
import { AnalyticsTrend } from "@/components/fuel-audit/analytics-trend";

const PRESETS: { preset: PeriodPreset; key: string }[] = [
  { preset: "invoice_1_15", key: "fuelPeriodInvoice1" },
  { preset: "invoice_16_end", key: "fuelPeriodInvoice2" },
  { preset: "month", key: "fuelPeriodMonth" },
  { preset: "quarter", key: "fuelPeriodQuarter" },
  { preset: "year", key: "fuelPeriodYear" },
];

const TAB_KEY: Record<GroupTab, string> = {
  model: "fuelAnalyticsTabModel",
  type: "vehicleType",
  route: "empRouteType",
};

const COMPARE_KEY: Record<CompareMode, string> = {
  prev: "fuelAnalyticsComparePrev",
  last_year: "fuelAnalyticsCompareLastYear",
};

export default async function FuelAnalyticsPage({
  searchParams,
}: {
  searchParams: Promise<{ preset?: string; anchor?: string; from?: string; to?: string; tab?: string; cmp?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const tz = session.organization.timezone;
  const canEdit = canEditModule(session, "fuel");
  // Право на обход машины: показание одометра снимают там, и ссылку на пустом месте
  // показываем только тому, кого /inspection пустит (гард «Обходы» или «Автопарк»).
  const canFixWalkaround = canEditModule(session, "inspection") || canEditModule(session, "fleet");
  const sp = await searchParams;
  // «Сегодня» — в поясе организации: в UTC до двух ночи по Берлину это вчера, и период
  // по умолчанию оказался бы прошлой половиной месяца.
  const period = periodFromSearch(sp, todayIn(tz));
  const tab = parseGroupTab(sp.tab);
  const cmp = parseCompare(sp.cmp);
  const compare = comparisonPeriod(period, cmp);
  const data = await getAnalytics(session, tz, period, compare);
  // Номер машины ведёт в автопарк только там, где он пустит: машина этой локации и право
  // «Автопарк»/«Мастерская» (гард /fleet/[id]); иначе — в топливную карточку (решение 2).
  const canOpenFleet = hasModuleAccess(session, "fleet") || hasModuleAccess(session, "maintenance");

  const day = (iso: string) => formatDate(`${iso}T12:00:00Z`, tz, locale);
  const chipClass = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1 text-xs font-medium ${
      active ? "border-accent bg-accent text-accent-foreground" : "border-border bg-card text-muted-foreground"
    }`;
  const arrow =
    "flex size-9 shrink-0 items-center justify-center rounded-full border border-border text-muted-foreground";
  const per100 = t(locale, data.product === "electric" ? "fuelKwhPer100" : "fuelPer100");

  /**
   * Дельта к периоду сравнения. Нет данных в периоде сравнения — дельты НЕТ вовсе
   * (решение 56); нечего сравнивать в одной метрике (например, медианы ещё нет) —
   * прочерк, а не ноль процентов.
   */
  const delta = (current: number | null, previous: number | null, tone: "spend" | "neutral") => {
    if (!data.comparison.hasData) return null;
    const trend = consumptionTrend(current, previous);
    if (!trend) return <p className="mt-0.5 text-xs text-muted-foreground">—</p>;
    const color =
      tone === "neutral" || trend.direction === "flat"
        ? "text-muted-foreground"
        : trend.direction === "up"
          ? "text-danger"
          : "text-success";
    return (
      <p className={`mt-0.5 text-xs tabular-nums ${color}`}>
        {trend.deltaPct > 0 ? "+" : ""}
        {formatNumber(trend.deltaPct, locale, 0)} %
      </p>
    );
  };

  return (
    <div className="space-y-3">
      <div className="min-w-0">
        <h1 className="text-xl font-semibold">{t(locale, "fuelAnalyticsTitle")}</h1>
        <p className="mt-1 text-sm leading-snug text-muted-foreground">{t(locale, "fuelAnalyticsHint")}</p>
        {/* 230: цифры по всей фирме, из какой локации ни открыть. Без этой строки число
            приняли бы за цифру одного депо — раньше экран считал только локацию. */}
        <p className="mt-1 text-xs leading-snug text-muted-foreground">
          {tFormat(locale, "fuelAnalyticsLocation", { name: session.company?.name ?? session.organization.name })}
        </p>
      </div>

      {/* Период — обычные ссылки: работает без JS, ссылкой делятся, «назад» возвращает туда же. */}
      <div className="space-y-2">
        <div className="flex items-center gap-2">
          <Link replace
            href={analyticsHref(previousPeriod(period), tab, cmp)}
            aria-label={t(locale, "fuelPeriodPrev")}
            className={arrow}
            scroll={false}
          >
            ‹
          </Link>
          <p className="min-w-0 flex-1 text-center text-sm font-medium tabular-nums">
            {day(period.from)} – {day(period.to)}
          </p>
          <Link replace
            href={analyticsHref(nextPeriod(period), tab, cmp)}
            aria-label={t(locale, "fuelPeriodNext")}
            className={arrow}
            scroll={false}
          >
            ›
          </Link>
        </div>
        <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "fuelFilters")}>
          {PRESETS.map(({ preset, key }) => (
            <Link replace
              key={preset}
              href={analyticsHref(resolvePeriod(preset, period.from), tab, cmp)}
              scroll={false}
              aria-current={period.preset === preset ? "page" : undefined}
              className={chipClass(period.preset === preset)}
            >
              {t(locale, key)}
            </Link>
          ))}
        </nav>
      </div>

      <nav className="flex flex-wrap items-center gap-1.5" aria-label={t(locale, "fuelAnalyticsCompare")}>
        <span className="text-xs text-muted-foreground">{t(locale, "fuelAnalyticsCompare")}:</span>
        {(Object.keys(COMPARE_KEY) as CompareMode[]).map((mode) => (
          <Link replace
            key={mode}
            href={analyticsHref(period, tab, mode)}
            scroll={false}
            aria-current={cmp === mode ? "page" : undefined}
            className={chipClass(cmp === mode)}
          >
            {t(locale, COMPARE_KEY[mode])}
          </Link>
        ))}
        <span className="text-xs tabular-nums text-muted-foreground">
          {day(compare.from)} – {day(compare.to)}
        </span>
      </nav>

      <section className="grid grid-cols-3 gap-2">
        <div className="rounded-2xl bg-card p-3 text-center shadow-sm">
          <p className="text-2xl font-semibold tabular-nums">
            {data.current.totals.unpriced === data.current.totals.count && data.current.totals.count > 0
              ? // Ни одной цены за период — «0,00 €» было бы неправдой: это не «ничего не
                // потратили», а «посчитать не по чему».
                "—"
              : `${formatNumber(data.current.totals.netAmount, locale, 2)} €`}
          </p>
          <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelTotalNet")}</p>
          {delta(data.current.totals.netAmount, data.comparison.totals.netAmount, "spend")}
        </div>
        <div className="rounded-2xl bg-card p-3 text-center shadow-sm">
          <p className="text-2xl font-semibold tabular-nums">{data.current.totals.count}</p>
          <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelTotalCount")}</p>
          {delta(data.current.totals.count, data.comparison.totals.count, "neutral")}
        </div>
        <div className="rounded-2xl bg-card p-3 text-center shadow-sm">
          <p className="text-2xl font-semibold tabular-nums">
            {data.current.medianConsumption != null
              ? formatNumber(data.current.medianConsumption, locale, 1)
              : "—"}
          </p>
          <p className="text-xs leading-snug text-muted-foreground">
            {t(locale, "fuelAnalyticsKpiMedian")}, {per100}
          </p>
          {delta(data.current.medianConsumption, data.comparison.medianConsumption, "spend")}
        </div>
      </section>

      {/* Решение 56: пустой период сравнения не рисует дельту, а называет действие. */}
      {!data.comparison.hasData && (
        <p className="rounded-2xl bg-card p-3 text-xs leading-snug text-muted-foreground shadow-sm">
          {t(locale, "fuelAnalyticsNoCompare")}
          {canEdit && (
            <span className={ACTION_ROW}>
              <Link href="/fuel/transactions/import" className={actionChipClasses()}>
                {t(locale, "fuelStatementUpload")} ›
              </Link>
            </span>
          )}
        </p>
      )}

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t(locale, "fuelAnalyticsGroupsTitle")}</h2>
        <nav className="flex flex-wrap gap-1.5" aria-label={t(locale, "fuelAnalyticsGroupsTitle")}>
          {GROUP_TABS.map((value) => (
            <Link replace
              key={value}
              href={analyticsHref(period, value, cmp)}
              scroll={false}
              aria-current={tab === value ? "page" : undefined}
              className={chipClass(tab === value)}
            >
              {t(locale, TAB_KEY[value])}
            </Link>
          ))}
        </nav>
        <AnalyticsGroups
          vehicles={data.vehicles}
          tab={tab}
          locale={locale}
          // Порог «группа набралась» — тот же, по которому молчит правило A11 и по
          // которому ниже написано «нужно от N машин»: иначе экран красил бы машину
          // красным там, где аудит находки не даёт.
          groupMinSize={data.gaps.groupMinSize}
          here={session.organization.id}
          canOpenFleet={canOpenFleet}
          empty={
            <>
              {t(locale, "fuelAnalyticsEmptyGroups")}
              {/* Показание снимают на обходе машины (с 21.09 отдельного «Обхода
                  одометра» нет), и ссылка идёт туда — но только тому, у кого право на
                  обходы есть: иначе /inspection отдало бы редирект вместо экрана. */}
              {canFixWalkaround && (
                <span className={ACTION_ROW}>
                  <Link href={ODOMETER_WALKAROUND_HREF} className={actionChipClasses()}>
                    {t(locale, "auditWhyOpenOdometer")} ›
                  </Link>
                </span>
              )}
            </>
          }
        />
        {/* Знак «≈» стоит у машин, чей расход посчитан по части периода: человек имеет
            право знать, что число не точное, до того, как на него сошлётся. */}
        <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelAnalyticsEstimatedHint")}</p>
      </section>

      <section className="space-y-2">
        <h2 className="text-sm font-semibold">{t(locale, "fuelAnalyticsTrendTitle")}</h2>
        <p className="text-xs leading-snug text-muted-foreground">{t(locale, "fuelAnalyticsTrendHint")}</p>
        <AnalyticsTrend
          series={data.series}
          product={data.product}
          locale={locale}
          empty={
            <>
              {t(locale, "fuelAnalyticsEmptyTrend")}
              {canEdit && (
                <span className={ACTION_ROW}>
                  <Link href="/fuel/transactions/import" className={actionChipClasses()}>
                    {t(locale, "fuelStatementUpload")} ›
                  </Link>
                </span>
              )}
            </>
          }
        />
      </section>

      {/* Решение 53: «сравнивать не с чем» — это не то же самое, что «отклонений нет».
          Числа здесь считаются тем же ключом группы, что и правило, иначе блок объяснял
          бы не то молчание. */}
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="text-sm font-semibold">{t(locale, "fuelAnalyticsWhyTitle")}</h2>
        {data.gaps.vehicles === 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">{t(locale, "noVehicles")}</p>
        ) : (
          <ul className="mt-2 space-y-1 text-sm leading-snug tabular-nums">
            <li>
              {tFormat(locale, "fuelAnalyticsWhySmallGroups", {
                n: String(data.gaps.notComparable),
                m: String(data.gaps.withConsumption),
                min: String(data.gaps.groupMinSize),
              })}
            </li>
            <li>
              {tFormat(locale, "fuelAnalyticsWhyNoRoute", {
                n: String(data.gaps.noRouteType),
                m: String(data.gaps.vehicles),
              })}
            </li>
            <li className={data.gaps.lastYearHasData ? "" : "text-warning"}>
              {t(locale, data.gaps.lastYearHasData ? "fuelAnalyticsWhyLastYearOk" : "fuelAnalyticsWhyNoLastYear")}
            </li>
          </ul>
        )}
        <p className="mt-2 text-xs leading-snug text-muted-foreground">
          {t(locale, "fuelAnalyticsWhyFixHint")}
          <span className={ACTION_ROW}>
            <Link href="/employees" className={actionChipClasses()}>
              {t(locale, "employees")} ›
            </Link>
          </span>
        </p>
      </section>
      {/* «Назад» с карточки машины возвращает к той же раскрытой группе и тому же месту
          (07.10): сначала раскрыть группы, потом вернуть прокрутку. */}
      <DetailsKeeper />
      <ScrollKeeper />
    </div>
  );
}
