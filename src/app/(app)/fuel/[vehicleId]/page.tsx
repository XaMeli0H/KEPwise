import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { notFound, redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t, tFormat } from "@/lib/i18n/messages";
import { formatNumber, todayIn } from "@/lib/i18n/datetime";
import { getManualOdometerPoints, getVehicleFuelHistory } from "@/lib/fuel/query";
import { companyScope } from "@/lib/fuel-audit/finding-details-server";
import { isUuid } from "@/lib/fuel-audit/validate";
import { isVehicleHere } from "@/lib/fuel/vehicle-link";
import type { ReportDb } from "@/lib/reports/export-db-server";
import { OdometerJournal } from "@/components/inspection/odometer-journal";
import { fuelUnitKeys } from "@/lib/fuel/units";
import { FuelEntryForm } from "@/components/fuel/fuel-entry-form";
import { FuelHistoryRow } from "@/components/fuel/fuel-history-row";
import { FuelChart } from "@/components/fuel/fuel-chart";
import { StatTable } from "@/components/ui/stat-table";
import { PERIODS, DEFAULT_PERIOD, isPeriod, periodRange, monthLabel, type Period } from "@/lib/period";

const PERIOD_LABEL: Record<Period, string> = {
  month: "periodMonth",
  quarter: "periodQuarter",
  year: "periodYear",
  all: "periodAll",
};

export default async function VehicleFuelPage({
  params,
  searchParams,
}: {
  params: Promise<{ vehicleId: string }>;
  searchParams: Promise<{ tab?: string; period?: string; year?: string }>;
}) {
  const { vehicleId } = await params;
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "fuel")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const tab = sp.tab === "stats" ? "stats" : "log";
  if (!isUuid(vehicleId)) notFound();

  // Топливо одно на фирму (230): из заправок и аудита сюда приходят машины ЛЮБОЙ локации
  // компании, и переход машина депо А → машина депо Б не должен ни переключать локацию, ни
  // давать отказ (решение владельца 2). Где стоит машина — служебным клиентом `companyScope`:
  // гард «Топливо» первой строкой, поиск только среди локаций компании этой сессии; машина
  // чужой фирмы с тем же uuid под фильтр не попадёт — «не найдено».
  const scope = await companyScope(session);
  const { data: located, error: locateErr } = await scope.db
    .from("vehicles").select("organization_id").eq("id", vehicleId).in("organization_id", scope.orgIds).maybeSingle();
  if (locateErr) throw new Error(`fuel vehicle location: ${locateErr.message}`);
  if (!located) notFound();
  const vehicleOrg = located.organization_id as string;
  // Машина другой локации — только чтение (прогулка п. 6): месяц, пробег и норма живут в её
  // депо и читаются там служебным клиентом (RLS этих таблиц человеку отсюда их не отдаст).
  const own = isVehicleHere(vehicleOrg, session.organization.id);
  const db = own ? undefined : (scope.db as unknown as ReportDb);
  const placeName = scope.places.get(vehicleOrg)?.name || session.company?.name || "";

  // Одной волной: ручные показания пробега не зависят от месячных строк.
  const [data, manualPoints] = await Promise.all([
    getVehicleFuelHistory(vehicleOrg, vehicleId, { db }),
    tab === "log" ? getManualOdometerPoints(vehicleOrg, vehicleId, db) : Promise.resolve([]),
  ]);
  if (!data) notFound();

  const fuelType = data.vehicle.fuel_type ?? "diesel";
  const per100 = t(locale, fuelUnitKeys(fuelType).per100);
  // Машина в архиве: её учёт открывается (история — часть учёта по HGB), но только на
  // чтение — месяц за списанную машину не заводят и не правят.
  const archived = data.vehicle.is_archived === true;
  // «Записать месяц» и правка строк — только в локации машины (прогулка п. 6).
  const canEdit = canEditModule(session, "fuel") && !archived && own;
  // Аннулировать показание пускают те же два права, что и update-политика 157, — и тоже
  // только в локации машины: точка журнала принадлежит её депо.
  const canVoidReading = (canEditModule(session, "fuel") || canEditModule(session, "fleet")) && !archived && own;
  const period = isPeriod(sp.period) ? sp.period : DEFAULT_PERIOD;

  // Статистика за период. «Всё» — браузер по годам (12 столбцов/год + стрелки ◂▸).
  // День компании, не UTC: ночью по Берлину UTC-дата это ещё вчера, и период
  // статистики («месяц», «квартал») сдвигался бы на сутки.
  const today = todayIn(session.organization.timezone);
  const dataYears = [...new Set(data.rows.map((r) => Number(r.periodMonth.slice(0, 4))))].sort(
    (a, b) => a - b,
  );
  const minYear = dataYears[0] ?? Number(today.slice(0, 4));
  const maxYear = dataYears[dataYears.length - 1] ?? Number(today.slice(0, 4));
  const reqYear = Number(sp.year);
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
  const inPeriod = data.rows.filter(
    (r) =>
      r.lPer100 != null &&
      (!range || (r.periodMonth >= range.from && r.periodMonth <= range.to)),
  );
  const avg = inPeriod.length
    ? inPeriod.reduce((s, r) => s + (r.lPer100 ?? 0), 0) / inPeriod.length
    : null;
  // График и таблица — хронологически (data.rows идёт от новых к старым).
  const asc = [...inPeriod].reverse();
  const chartPoints = asc.map((r) => ({
    label: r.periodMonth.slice(5, 7), // MM
    value: r.lPer100 as number,
    anomaly: r.anomaly,
  }));
  const tableAsc = asc.map((r, i) => ({
    label: monthLabel(r.periodMonth.slice(0, 7), locale),
    value: r.lPer100 as number,
    delta: i > 0 ? (r.lPer100 as number) - (asc[i - 1].lPer100 as number) : null,
  }));
  const fuelTable = [...tableAsc].reverse(); // в таблице — новые сверху

  const tabCls = (active: boolean) =>
    `flex-1 rounded-full px-3 py-2 text-center text-sm font-medium transition ${
      active ? "bg-accent text-accent-foreground" : "bg-card text-muted-foreground"
    }`;

  return (
    <div className="space-y-4">
      <div>
        <h1 className="text-xl font-extrabold tracking-wide">{data.vehicle.plate_number}</h1>
        <p className="text-xs text-muted-foreground">
          {/* Закреплённый водитель вместо номера по программе (07.10). */}
          {[[data.vehicle.make, data.vehicle.model].filter(Boolean).join(" "), data.vehicle.driver?.full_name].filter(Boolean).join(" · ")}
        </p>
        {archived && (
          <p className="mt-2 rounded-xl border border-border bg-muted/50 p-2 text-xs text-muted-foreground">
            {t(locale, "fuelVehicleArchivedNote")}
          </p>
        )}
        {/* Машина другой локации: вместо «Записать месяц» — где это делается. Без строки
            пропавшая форма читалась бы как «нет права», а дело в месте, не в праве. */}
        {!own && (
          <p className="mt-2 rounded-xl border border-border bg-muted/50 p-2 text-xs text-muted-foreground">
            {tFormat(locale, "fuelVehicleOtherLocation", { name: placeName })}
          </p>
        )}
      </div>

      <div className="flex gap-2">
        <Link replace href={`/fuel/${vehicleId}`} scroll={false} className={tabCls(tab === "log")}>
          {t(locale, "fuelLog")}
        </Link>
        <Link replace href={`/fuel/${vehicleId}?tab=stats`} scroll={false} className={tabCls(tab === "stats")}>
          {t(locale, "statistics")}
        </Link>
      </div>

      {tab === "log" ? (
        <>
          {canEdit && (
            <FuelEntryForm
              vehicleId={vehicleId}
              previousOdometer={data.previousOdometer}
              fuelType={fuelType}
            />
          )}

          <section className="rounded-2xl bg-card p-4 shadow-sm">
            <p className="text-sm font-medium">{t(locale, "fuelHistory")}</p>
            {/* Порог перерасхода — один на весь раздел «Топливо» (решение 32), и человек
                должен видеть, от какого числа его посчитали: «перерасход» без границы
                нечем проверить. Машине без нормы подпись не нужна — перерасход ей не
                считается вовсе, и объяснять было бы нечего. */}
            {data.norm != null && (
              <p className="mb-2 mt-0.5 text-xs text-muted-foreground">
                {tFormat(locale, "fuelOverLimitHint", { n: formatNumber(data.thresholdPct, locale, 0) })}
              </p>
            )}
            {data.rows.length === 0 ? (
              <p className="mt-2 text-sm text-muted-foreground">{t(locale, "fuelNoData")}</p>
            ) : (
              <div className="mt-2 space-y-2">
                {data.rows.map((r) => {
                  // Сумма по выпискам за ТОТ ЖЕ месяц (решение 29): показываем рядом,
                  // ничего не переписывая. Нет выписок за месяц — нет и строки: ноль
                  // читался бы как «не заправлялись», хотя мы этого не знаем.
                  const fromStatements = data.statementByMonth.get(r.periodMonth.slice(0, 7)) ?? null;
                  // Копейки расхождения — это округление в файле провайдера, а не повод
                  // звать человека разбираться. Порог в пол-литра отделяет шум от смысла.
                  const diff = fromStatements == null ? 0 : fromStatements - r.liters;
                  const differs = Math.abs(diff) > 0.5;
                  return (
                    <div
                      key={r.id}
                      className="space-y-1 border-b border-border pb-2 last:border-0 last:pb-0"
                    >
                      <FuelHistoryRow row={r} fuelType={fuelType} canEdit={canEdit} />
                      {fromStatements != null && (
                        <p className={`text-xs ${differs ? "font-medium text-foreground" : "text-muted-foreground"}`}>
                          {t(locale, "fuelFromStatements")}:{" "}
                          {formatNumber(fromStatements, locale, 1)} {t(locale, fuelUnitKeys(fuelType).unit)}
                          {differs && (
                            <span className="text-muted-foreground">
                              {" "}
                              ({diff > 0 ? "+" : "−"}
                              {formatNumber(Math.abs(diff), locale, 1)})
                            </span>
                          )}
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Ручные показания пробега — здесь же их и аннулируют: опечатку в месячной
              строке человек с правом «Топливо» чинит там, где ошибся (ночной аудит 27.09). */}
          {manualPoints.length > 0 && (
            <OdometerJournal
              entries={manualPoints}
              canVoid={canVoidReading}
              tz={session.organization.timezone}
              title="fuelManualReadings"
            />
          )}
        </>
      ) : (
        <section className="space-y-4 rounded-2xl bg-card p-4 shadow-sm">
          <div className="no-scrollbar flex gap-1.5 overflow-x-auto">
            {PERIODS.map((p) => {
              const href =
                p === DEFAULT_PERIOD
                  ? `/fuel/${vehicleId}?tab=stats`
                  : `/fuel/${vehicleId}?tab=stats&period=${p}`;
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
                href={`/fuel/${vehicleId}?tab=stats&period=all&year=${year - 1}`}
                scroll={false}
                aria-label="‹"
                className={`rounded-lg px-3 py-1 text-lg leading-none ${year <= minYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
              >
                ‹
              </Link>
              <span className="min-w-12 text-center text-sm font-bold tabular-nums">{year}</span>
              <Link replace
                href={`/fuel/${vehicleId}?tab=stats&period=all&year=${year + 1}`}
                scroll={false}
                aria-label="›"
                className={`rounded-lg px-3 py-1 text-lg leading-none ${year >= maxYear ? "pointer-events-none opacity-25" : "text-muted-foreground hover:bg-muted"}`}
              >
                ›
              </Link>
            </div>
          )}

          {chartPoints.length === 0 ? (
            <p className="py-6 text-center text-sm text-muted-foreground">{t(locale, "fuelNoData")}</p>
          ) : (
            <>
              <div className="flex items-baseline justify-between">
                <p className="text-xs uppercase tracking-wide text-muted-foreground">
                  {t(locale, "fuelAvg")}
                </p>
                <p className="text-lg font-bold tabular-nums">
                  {avg != null ? formatNumber(avg, locale, 1) : "—"}{" "}
                  <span className="text-xs font-normal text-muted-foreground">{per100}</span>
                </p>
              </div>
              <FuelChart points={chartPoints} locale={locale} />
              <StatTable
                rows={fuelTable}
                valueLabel={per100}
                periodLabel={t(locale, "periodMonth")}
                format={(n) => formatNumber(n, locale, 1)}
                moreLabel={t(locale, "showMore")}
              />
            </>
          )}
        </section>
      )}
    </div>
  );
}
