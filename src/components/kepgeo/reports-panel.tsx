"use client";

// Отчёты KEPgeo — вкладка шторки (/kepgeo?tab=reports). С 30.09 — вариант C
// владельца: «сколько в какой день, месяц, период ушло топлива, сколько
// километров проехала машина». Сверху поиск (номер или водитель) и период
// «День · Неделя · Месяц · Период» со стрелками ‹ ›, ниже итог парка и список
// машин с итогом; нажатие раскрывает таблицу «дата · км · л · л/100».
//
// Данные — `GET /v1/summary/daily` (сутки по поясу фирмы). «Нет данных» по
// литрам — отдельное слово, не 0: у периода до счётчика расхода (28.09) Traccar
// отдавал 0 л, и «Этот месяц» показывал 0,0 (баг владельца 30.09). То же в
// итогах: машина или парк без единого дня с литрами — «нет данных», а не 0,0
// (QA 30.09). Период по
// календарю фирмы: «сегодня» приходит с сервера, не с часов телефона.
import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { fleetDaily, type FleetDailyResult } from "@/lib/actions/kepgeo-reports";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import { csvNumber } from "@/lib/telematics/kepgeo-history";
import { weekdayLabels } from "@/lib/telematics/kepgeo-events";
import {
  buildDailyCsv,
  canGoForward,
  DAILY_MAX_DAYS,
  fleetTotals,
  isoWeekday,
  periodDays,
  periodRange,
  REPORT_PERIODS,
  shiftAnchor,
  vehicleTotals,
  type ReportPeriod,
} from "@/lib/telematics/kepgeo-daily";
import { driverTotals, filterDriverRows, vehicleDriverSplit, type DriverDayRow } from "@/lib/telematics/kepgeo-drivers";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";
import { InitialsAvatar } from "@/components/ui/initials-avatar";
import { downloadBlob } from "@/lib/download/client";
import { DateField } from "@/components/ui/date-field";

const PERIOD_LABEL: Record<ReportPeriod, string> = { day: "kgRepDay", week: "kgRepWeek", month: "kgRepMonthShort", custom: "kgHistPeriod" };
const field = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

export function ReportsPanel({
  locale,
  timezone,
  today,
  canRead = true,
  onShowVehicle = null,
  canShow = () => false,
}: {
  locale: Locale;
  timezone: string | null;
  today: string;
  /** Можно спрашивать провайдера от имени фирмы: не наблюдатель без сессии поддержки (R1). */
  canRead?: boolean;
  /** Показать машину на карте. */
  onShowVehicle?: ((externalId: string) => void) | null;
  /** Есть ли у машины точка на карте (иначе номер — не кнопка). */
  canShow?: (externalId: string) => boolean;
}) {
  const { t, tf, tError } = useI18n();
  const [period, setPeriod] = useState<ReportPeriod>("week");
  const [anchor, setAnchor] = useState(today);
  const [custom, setCustom] = useState(() => periodRange("week", today, today));
  const [result, setResult] = useState<FleetDailyResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // «По машинам / По водителям» (владелец 05.10): кто сколько проехал.
  const [view, setView] = useState<"vehicles" | "drivers">("vehicles");
  const [busy, startBusy] = useTransition();
  const started = useRef(false);
  const labels = useMemo(() => weekdayLabels(locale, timezone), [locale, timezone]);

  const range = period === "custom" ? custom : periodRange(period, anchor, today);

  const load = (since: string, until: string) => {
    if (!canRead) return;
    const days = periodDays(since, until);
    if (days === null) {
      setError(t("kgRepRangeBad"));
      return;
    }
    if (days > DAILY_MAX_DAYS) {
      setError(t("kgRepDailyTooLong"));
      return;
    }
    setError(null);
    startBusy(async () => {
      try {
        setResult(await fleetDaily({ since, until }));
      } catch (e) {
        setError(tError(errorCode(e)));
      }
    });
  };

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    load(range.since, range.until);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const choose = (p: ReportPeriod) => {
    setPeriod(p);
    if (p === "custom") return;
    setAnchor(today);
    const r = periodRange(p, today, today);
    load(r.since, r.until);
  };
  const step = (dir: -1 | 1) => {
    if (period === "custom") return;
    const next = shiftAnchor(period, anchor, dir, today);
    setAnchor(next);
    const r = periodRange(period, next, today);
    load(r.since, r.until);
  };

  const plateOf = (id: string) => result?.plates[id] ?? id;
  // Водитель — кто отвечал за машину в момент поездки (передачи и закрепления); у дня
  // с передачей строк две, у каждой свой водитель.
  const nameOf = (id: string | null) => (id ? (result?.driverNames[id] ?? "") : "");
  const driverLabel = (id: string | null) => nameOf(id) || t("kgRepNoDriver");
  const isInFleet = (vehicleId: string) => Boolean(result?.inFleet.includes(vehicleId));
  const all = useMemo(() => (result ? vehicleTotals(result.rows) : []), [result]);
  // Поиск — по строкам: фамилия оставляет только дни этого человека, номер — машину целиком.
  const rows: DriverDayRow[] = result ? filterDriverRows(result.rows, q, plateOf, nameOf) : [];
  const list = vehicleTotals(rows);
  const fleet = fleetTotals(list);
  // Вид «По водителям» — только машины автопарка: у трекера вне парка водителя нет по
  // определению, и его километры раздули бы «не указан» (прогулка 05.10, находка 6).
  const drivers = driverTotals(rows.filter((r) => isInFleet(r.vehicleId)));
  const outsideFleet = new Set(rows.filter((r) => !isInFleet(r.vehicleId)).map((r) => r.vehicleId)).size;
  const num = (n: number, digits = 0) => formatNumber(n, locale, digits);
  const day = (d: string) => formatDate(`${d}T12:00:00Z`, "UTC", locale);
  const rangeLabel = range.since === range.until ? day(range.since) : `${day(range.since)} – ${day(range.until)}`;

  const download = () => {
    if (!result) return;
    const csv = buildDailyCsv(
      list,
      { vehicle: t("kgRepColVehicle"), driver: t("kgRepDriverCol"), date: t("kgRepColDate"), km: t("kgHistColDistanceKm"), fuel: t("kgHistColFuelL"), per100: t("kgRepPer100"), noData: t("kgRepNoData") },
      plateOf,
      (row) => (isInFleet(row.vehicleId) ? driverLabel((row as DriverDayRow).driverId) : ""),
      csvNumber(locale),
      locale,
    );
    // Общий путь скачивания: на iPhone с экрана «Домой» — меню «Поделиться» (02.10).
    void downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), `KEPgeo_${result.since}_${result.until}.csv`);
  };
  const toggle = (id: string) =>
    setOpen((cur) => {
      const next = new Set(cur);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const noData = <span className="rounded-md border border-dashed border-foreground/25 bg-foreground/[0.05] px-1.5 text-[11px] text-muted-foreground">{t("kgRepNoData")}</span>;
  const arrow = "grid size-8 place-items-center rounded-lg bg-card text-muted-foreground disabled:opacity-40";

  return (
    <div className="space-y-3 px-1 pt-1">
      {/* Поиск сверху — номер или водитель (владелец 30.09). */}
      <label className="flex min-h-11 items-center gap-2 rounded-xl border border-border bg-card px-3">
        <AppIcon name="search" className="size-4 shrink-0 text-muted-foreground" />
        <input
          type="search"
          id="kg-rep-search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder={t("kgSearchPlaceholder")}
          aria-label={t("kgSearchPlaceholder")}
          className="min-w-0 flex-1 bg-transparent text-sm outline-none"
        />
      </label>

      <div role="group" className="grid grid-cols-4 gap-1 rounded-2xl bg-card p-1">
        {REPORT_PERIODS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={period === p}
            onClick={() => choose(p)}
            className={`min-h-9 rounded-xl text-[13px] ${period === p ? "bg-accent font-semibold text-white" : "text-muted-foreground"}`}
          >
            {t(PERIOD_LABEL[p])}
          </button>
        ))}
      </div>

      {period === "custom" ? (
        <form
          className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            load(custom.since, custom.until);
          }}
        >
          <label className="min-w-32 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepFrom")}</span>
            <DateField id="kg-rep-since" value={custom.since} max={custom.until || today} onChange={(e) => setCustom((r) => ({ ...r, since: e.target.value }))} className={field} required />
          </label>
          <label className="min-w-32 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepTo")}</span>
            <DateField id="kg-rep-until" value={custom.until} min={custom.since || undefined} max={today} onChange={(e) => setCustom((r) => ({ ...r, until: e.target.value }))} className={field} required />
          </label>
          <Button type="submit" loading={busy}>
            {t("kgRepShow")}
          </Button>
        </form>
      ) : (
        <div className="flex items-center gap-2">
          <button type="button" className={arrow} onClick={() => step(-1)} disabled={busy} aria-label={t("kgRepPrev")}>
            ‹
          </button>
          <span className="text-sm tabular-nums">{rangeLabel}</span>
          <button type="button" className={arrow} onClick={() => step(1)} disabled={busy || !canGoForward(period, anchor, today)} aria-label={t("kgRepNext")}>
            ›
          </button>
          {result && list.length > 0 && (
            <button type="button" onClick={download} className="ml-auto inline-flex items-center gap-1 rounded-lg border border-border px-2 py-1 text-xs text-muted-foreground">
              <AppIcon name="download" className="size-3.5" /> CSV
            </button>
          )}
        </div>
      )}

      {!canRead && <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">{t("kgObserverSupportOnly")}</p>}
      {error && (
        <p role="alert" className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          {error}
        </p>
      )}
      {busy && !result && <p className="text-sm text-muted-foreground">{t("kgHistLoading")}</p>}

      {result && (
        <div className={`space-y-2 ${busy ? "opacity-60" : ""}`} aria-busy={busy || undefined}>
          {all.length === 0 ? (
            <div className="rounded-2xl bg-card p-4 text-center">
              <p className="text-sm font-medium">{t("kgRepEmpty")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("kgRepEmptyHint")}</p>
            </div>
          ) : (
            <>
              {/* Весь парк (или найденное поиском): литры · км · л/100. */}
              <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 rounded-2xl bg-card px-3.5 py-3">
                <span className="text-xs text-muted-foreground">{t("kgRepFleet")}</span>
                <span className="text-sm font-semibold tabular-nums">
                  {fleet.liters === null ? noData : <span className="text-accent">{num(fleet.liters, 1)} {t("kgLitersUnit")}</span>} · {num(fleet.km)} km
                  {fleet.per100 !== null && <span className="text-muted-foreground"> · {num(fleet.per100, 1)} {t("kgRepPer100")}</span>}
                </span>
                {/* Ни одного дня с литрами — не «не за все дни», а «литров нет» (QA 30.09). */}
                {fleet.unknownDays > 0 && (
                  <p className="w-full text-[11.5px] text-warning">{fleet.knownDays === 0 ? t("kgRepNoLiters") : tf("kgRepPartial", { n: fleet.unknownDays })}</p>
                )}
              </div>

              <div role="group" className="grid grid-cols-2 gap-1 rounded-2xl bg-card p-1">
                {(["vehicles", "drivers"] as const).map((k) => (
                  <button
                    key={k}
                    type="button"
                    aria-pressed={view === k}
                    onClick={() => setView(k)}
                    className={`min-h-9 rounded-xl text-[13px] ${view === k ? "bg-foreground/10 font-semibold" : "text-muted-foreground"}`}
                  >
                    {t(k === "vehicles" ? "kgRepByVehicle" : "kgRepByDriver")}
                  </button>
                ))}
              </div>
              <p className="px-1 text-[11px] text-muted-foreground">{t("kgRepDriverSource")}</p>
              {/* Обещание «день с передачей делится» выполнено не везде — сказать прямо (QA 05.10, T1). */}
              {result.unsplitDays > 0 && (
                <p role="status" className="rounded-xl bg-warning/10 px-3 py-2 text-xs text-warning">
                  {tf("kgRepUnsplitDays", { n: result.unsplitDays })}
                </p>
              )}

              {list.length === 0 ? (
                <div className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground">{t("nothingFound")}</div>
              ) : view === "drivers" ? (
                <DriversList
                  drivers={drivers}
                  outsideFleet={outsideFleet}
                  open={open}
                  toggle={toggle}
                  driverLabel={driverLabel}
                  plateOf={plateOf}
                  num={num}
                  day={day}
                  weekday={(d) => labels[isoWeekday(d)]}
                  noData={noData}
                />
              ) : (
                <ul className="space-y-2">
                  {list.map((v) => {
                    const plate = plateOf(v.vehicleId);
                    const isOpen = open.has(v.vehicleId);
                    const known = result.inFleet.includes(v.vehicleId);
                    // Водители машины за период: один — имя; несколько — кто сколько (05.10).
                    const split = known ? vehicleDriverSplit(v.days as DriverDayRow[]) : [];
                    const severalDrivers = split.length > 1;
                    const high = v.per100 !== null && fleet.per100 !== null && v.per100 > fleet.per100 * 1.15;
                    return (
                      <li key={v.vehicleId} className="overflow-hidden rounded-2xl bg-card">
                        <button type="button" aria-expanded={isOpen} onClick={() => toggle(v.vehicleId)} className="flex w-full items-center gap-3 px-3.5 py-3 text-left">
                          <InitialsAvatar name={plate.replace(/^[A-ZÄÖÜ]+-?/i, "") || plate} seed={v.vehicleId} size={34} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline justify-between gap-2">
                              <span className="truncate font-semibold">{plate}</span>
                              <span className="shrink-0 text-sm font-semibold tabular-nums">
                                {v.liters === null ? noData : `${num(v.liters, 1)} ${t("kgLitersUnit")}`} · {num(v.km)} km
                              </span>
                            </div>
                            <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                              <span className="truncate">
                                {!known
                                  ? t("kgNotInFleet")
                                  : severalDrivers
                                    ? split.map((x) => `${driverLabel(x.driverId)} ${num(x.km)} km`).join(" · ")
                                    : driverLabel(split[0]?.driverId ?? null)}
                                {result.clamped[v.vehicleId] && ` · ${tf("kgRepDataSince", { date: formatDate(result.clamped[v.vehicleId], timezone, locale) })}`}
                              </span>
                              {v.per100 !== null && (
                                <span className={`shrink-0 tabular-nums ${high ? "text-warning" : ""}`}>
                                  {num(v.per100, 1)} {t("kgRepPer100")}
                                </span>
                              )}
                            </div>
                          </div>
                          <span className={`text-xs text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`}>▶</span>
                        </button>
                        {isOpen && (
                          <div className="border-t border-border">
                            <table className="w-full text-[13px] tabular-nums">
                              <thead>
                                <tr className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">
                                  <th className="px-3.5 py-1.5 text-left font-medium">{t("kgRepColDate")}</th>
                                  <th className="px-2 py-1.5 text-right font-medium">km</th>
                                  <th className="px-2 py-1.5 text-right font-medium">{t("kgLitersUnit")}</th>
                                  <th className="px-3.5 py-1.5 text-right font-medium">{t("kgRepPer100")}</th>
                                </tr>
                              </thead>
                              <tbody>
                                {(v.days as DriverDayRow[]).map((d, i) => {
                                  const p100 = d.liters !== null && d.distanceKm >= 5 ? (d.liters / d.distanceKm) * 100 : null;
                                  const idle = d.distanceKm === 0 && (d.liters ?? 0) === 0;
                                  return (
                                    <tr key={`${d.day}|${i}`} className={`border-t border-border/60 ${idle ? "text-muted-foreground" : ""}`}>
                                      <td className="px-3.5 py-1.5">
                                        {day(d.day)} <span className="text-[11px] text-muted-foreground">{labels[isoWeekday(d.day)]}</span>
                                        {/* Водитель у дня — когда их в периоде несколько; часть дня — после передачи. */}
                                        {(severalDrivers || d.split) && (
                                          <span className="block text-[11px] text-muted-foreground">
                                            {driverLabel(d.driverId)}
                                            {d.split && ` · ${t("kgRepPartOfDay")}`}
                                          </span>
                                        )}
                                      </td>
                                      <td className="px-2 py-1.5 text-right">{num(d.distanceKm)}</td>
                                      <td className="px-2 py-1.5 text-right">{d.liters === null ? noData : num(d.liters, 1)}</td>
                                      <td className="px-3.5 py-1.5 text-right">{p100 === null ? "—" : num(p100, 1)}</td>
                                    </tr>
                                  );
                                })}
                              </tbody>
                            </table>
                            {v.unknownDays > 0 && <p className="px-3.5 pb-2 pt-1 text-[11px] text-muted-foreground">{t("kgRepNoDataHint")}</p>}
                            {onShowVehicle && canShow(v.vehicleId) && (
                              <button type="button" onClick={() => onShowVehicle(v.vehicleId)} className="px-3.5 pb-3 text-xs text-accent underline">
                                {t("kgHistOnMap")}
                              </button>
                            )}
                          </div>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Вид «По водителям» (владелец 05.10): строка — человек, км и литры по всем его
 * машинам; раскрывается до машин и дней. Без подсветки «выше среднего»: у водителей
 * разные машины, и сравнение л/100 между ними пометило бы человека из-за фургона
 * (прогулка 05.10, находка 7) — сравнивают внутри машины.
 */
function DriversList({
  drivers,
  outsideFleet,
  open,
  toggle,
  driverLabel,
  plateOf,
  num,
  day,
  weekday,
  noData,
}: {
  drivers: ReturnType<typeof driverTotals>;
  outsideFleet: number;
  open: ReadonlySet<string>;
  toggle: (id: string) => void;
  driverLabel: (id: string | null) => string;
  plateOf: (id: string) => string;
  num: (n: number, digits?: number) => string;
  day: (d: string) => string;
  weekday: (d: string) => string;
  noData: React.ReactNode;
}) {
  const { t, tf } = useI18n();
  // Ни одной машины парка в выборке: трекеры ещё не сшиты с автопарком или поиск нашёл
  // только трекеры вне парка. Пустой список под километрами выглядел сломанным (QA 05.10, E1).
  if (drivers.length === 0) {
    return (
      <div className="rounded-2xl bg-card p-4 text-center text-sm text-muted-foreground">
        <p>{t("kgRepNoFleetDrivers")}</p>
        {outsideFleet > 0 && <p className="mt-1 text-xs">{tf("kgRepOutsideFleet", { n: outsideFleet })}</p>}
      </div>
    );
  }
  return (
    <>
      <ul className="space-y-2">
        {drivers.map((d) => {
          const key = `driver:${d.driverId ?? "none"}`;
          const isOpen = open.has(key);
          const name = driverLabel(d.driverId);
          return (
            <li key={key} className="overflow-hidden rounded-2xl bg-card">
              <button type="button" aria-expanded={isOpen} onClick={() => toggle(key)} className="flex w-full items-center gap-3 px-3.5 py-3 text-left">
                <InitialsAvatar name={name} seed={d.driverId ?? "none"} size={34} />
                <div className="min-w-0 flex-1">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className={`truncate font-semibold ${d.driverId ? "" : "text-muted-foreground"}`}>{name}</span>
                    <span className="shrink-0 text-sm font-semibold tabular-nums">
                      {d.liters === null ? noData : `${num(d.liters, 1)} ${t("kgLitersUnit")}`} · {num(d.km)} km
                    </span>
                  </div>
                  <div className="flex items-baseline justify-between gap-2 text-xs text-muted-foreground">
                    <span className="truncate">{d.vehicles.map((v) => plateOf(v.vehicleId)).join(" · ")}</span>
                    {d.per100 !== null && (
                      <span className="shrink-0 tabular-nums">
                        {num(d.per100, 1)} {t("kgRepPer100")}
                      </span>
                    )}
                  </div>
                </div>
                <span className={`text-xs text-muted-foreground transition-transform ${isOpen ? "rotate-90" : ""}`}>▶</span>
              </button>
              {isOpen && (
                <div className="border-t border-border">
                  {!d.driverId && <p className="px-3.5 pt-2 text-[11px] text-muted-foreground">{t("kgRepNoDriverHint")}</p>}
                  {d.vehicles.map((v) => (
                    <div key={v.vehicleId} className="border-t border-border/60 first:border-t-0">
                      <p className="flex items-baseline justify-between gap-2 px-3.5 pt-2 text-[13px] font-medium">
                        <span className="truncate">{plateOf(v.vehicleId)}</span>
                        <span className="shrink-0 tabular-nums text-muted-foreground">
                          {v.liters === null ? noData : `${num(v.liters, 1)} ${t("kgLitersUnit")}`} · {num(v.km)} km
                          {v.per100 !== null && ` · ${num(v.per100, 1)} ${t("kgRepPer100")}`}
                        </span>
                      </p>
                      <table className="w-full text-[13px] tabular-nums">
                        <tbody>
                          {v.rows.map((r, i) => {
                            const p100 = r.liters !== null && r.distanceKm >= 5 ? (r.liters / r.distanceKm) * 100 : null;
                            return (
                              <tr key={`${r.day}|${i}`} className={r.distanceKm === 0 ? "text-muted-foreground" : ""}>
                                <td className="px-3.5 py-1">
                                  {day(r.day)} <span className="text-[11px] text-muted-foreground">{weekday(r.day)}</span>
                                  {r.split && <span className="text-[11px] text-muted-foreground"> · {t("kgRepPartOfDay")}</span>}
                                </td>
                                <td className="px-2 py-1 text-right">{num(r.distanceKm)}</td>
                                <td className="px-2 py-1 text-right">{r.liters === null ? noData : num(r.liters, 1)}</td>
                                <td className="px-3.5 py-1 text-right">{p100 === null ? "—" : num(p100, 1)}</td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  ))}
                  <div className="pb-2" />
                </div>
              )}
            </li>
          );
        })}
      </ul>
      {outsideFleet > 0 && <p className="px-1 text-[11px] text-muted-foreground">{tf("kgRepOutsideFleet", { n: outsideFleet })}</p>}
    </>
  );
}
