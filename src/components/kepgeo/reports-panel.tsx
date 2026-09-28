"use client";

// Отчёты KEPgeo (спек 2026-09-26, § 4 `GET /v1/summary`, этап 5): сводка по
// парку за период — таблица по машинам (км, макс./средняя скорость, моточасы,
// топливо), строка итога, CSV, пометка «данные с …» у машин, чью историю
// провайдер зажал датой назначения трекера.
//
// Период — датами формы; пресеты считаются от «сегодня» в поясе фирмы, которое
// приходит с сервера (`todayIn`), не от часов телефона. Границы суток в ISO
// считает action, клиент шлёт только даты. Первый показ — последние 7 дней,
// сам, при открытии: пустая таблица с кнопкой была бы лишним нажатием.
//
// С 27.09 — вкладка шторки над картой (/kepgeo?tab=reports), не своя страница;
// номер машины с точкой на карте — кнопка «покажи её на карте».
import { useEffect, useRef, useState, useTransition } from "react";
import { fleetSummary, type FleetSummaryResult } from "@/lib/actions/kepgeo-reports";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDate, formatNumber } from "@/lib/i18n/datetime";
import { csvNumber } from "@/lib/telematics/kepgeo-history";
import type { Locale } from "@/lib/i18n/locales";
import {
  buildSummaryCsv,
  presetRange,
  RANGE_PRESETS,
  sortSummary,
  summaryFileName,
  summaryRange,
  summaryTotals,
  type RangePreset,
} from "@/lib/telematics/kepgeo-zones";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";

// «7 дней» и «Период» — те же ключи, что у истории и событий: одно слово на всех экранах.
const PRESET_LABEL: Record<RangePreset, string> = { "7d": "kgRange7d", month: "kgRepMonth", prevMonth: "kgRepPrevMonth", quarter: "kgRepQuarter", custom: "kgHistPeriod" };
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
  const [preset, setPreset] = useState<RangePreset>("7d");
  const [range, setRange] = useState(() => presetRange("7d", today));
  const [result, setResult] = useState<FleetSummaryResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, startBusy] = useTransition();
  const started = useRef(false);

  const load = (since: string, until: string) => {
    if (!canRead) return;
    // Тот же разбор, что на сервере: кривой период отбивается до запроса.
    const check = summaryRange(since, until, timezone);
    if (!check.ok) {
      setError(t(check.code));
      return;
    }
    setError(null);
    startBusy(async () => {
      try {
        setResult(await fleetSummary({ since, until }));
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

  const choose = (p: RangePreset) => {
    setPreset(p);
    if (p === "custom") return;
    const r = presetRange(p, today);
    setRange(r);
    load(r.since, r.until);
  };

  const num = (n: number | null, digits = 0) => (n === null ? "—" : formatNumber(n, locale, digits));
  const plateOf = (id: string) => result?.plates[id] ?? id;
  const rows = result ? sortSummary(result.rows, plateOf) : [];
  const totals = summaryTotals(rows);
  const days = summaryRange(range.since, range.until, timezone);

  const download = () => {
    if (!result) return;
    // CSV — как у истории: заголовки с единицами («Kraftstoff (l)»), числа без
    // группировки разрядов (`csvNumber`), колонка зажима — своим словом.
    const csv = buildSummaryCsv(
      { rows: result.rows, clamped: result.clamped },
      {
        sheet: `KEPgeo ${result.since} – ${result.until}`,
        vehicle: t("kgRepColVehicle"),
        km: t("kgHistColDistanceKm"),
        max: t("kgHistColMaxKmh"),
        avg: t("kgHistColAvgKmh"),
        hours: t("kgHistColEngineH"),
        fuel: t("kgHistColFuelL"),
        from: t("kgRepColDataFrom"),
        total: t("kgRepTotal"),
      },
      plateOf,
      csvNumber(locale),
      (iso) => formatDate(iso, timezone, locale),
    );
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = summaryFileName(result.since, result.until);
    a.click();
    URL.revokeObjectURL(url);
  };

  const th = "px-2 py-2 text-left text-[10.5px] font-mono uppercase tracking-[0.08em] text-muted-foreground";
  const td = "px-2 py-2 tabular-nums";

  return (
    <div className="space-y-3 px-1 pt-1">
      <p className="text-xs text-muted-foreground">{t("kgRepHint")}</p>

      <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
        {RANGE_PRESETS.map((p) => (
          <button
            key={p}
            type="button"
            aria-pressed={preset === p}
            onClick={() => choose(p)}
            className={`shrink-0 rounded-full border px-3 py-1.5 text-[13px] ${
              preset === p ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"
            }`}
          >
            {t(PRESET_LABEL[p])}
          </button>
        ))}
      </div>

      {preset === "custom" && (
        <form
          className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-3"
          onSubmit={(e) => {
            e.preventDefault();
            load(range.since, range.until);
          }}
        >
          <label className="min-w-36 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepFrom")}</span>
            <input type="date" name="since" value={range.since} max={range.until || undefined} onChange={(e) => setRange((r) => ({ ...r, since: e.target.value }))} className={field} required />
          </label>
          <label className="min-w-36 flex-1 space-y-1">
            <span className="text-xs text-muted-foreground">{t("kgRepTo")}</span>
            <input type="date" name="until" value={range.until} min={range.since || undefined} onChange={(e) => setRange((r) => ({ ...r, until: e.target.value }))} className={field} required />
          </label>
          <Button type="submit" loading={busy}>
            {t("kgRepShow")}
          </Button>
        </form>
      )}

      {!canRead && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">{t("kgObserverSupportOnly")}</p>
      )}
      {error && (
        <p role="alert" className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-sm">
          {error}
        </p>
      )}

      {busy && !result && <p className="text-sm text-muted-foreground">{t("kgHistLoading")}</p>}

      {result && (
        <div className={`space-y-2 ${busy ? "opacity-60" : ""}`} aria-busy={busy || undefined}>
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
              {formatDate(`${result.since}T12:00:00Z`, "UTC", locale)} – {formatDate(`${result.until}T12:00:00Z`, "UTC", locale)} ·{" "}
              {tf("kgRepVehiclesN", { n: rows.length, d: days.ok ? days.days : 0 })}
            </p>
            {rows.length > 0 && (
              <button type="button" onClick={download} className="ml-auto inline-flex items-center gap-1.5 text-sm text-accent underline">
                <AppIcon name="download" className="size-4" /> {t("kgHistCsv")}
              </button>
            )}
          </div>

          {rows.length === 0 ? (
            <div className="rounded-2xl bg-card p-4 text-center">
              <p className="text-sm font-medium">{t("kgRepEmpty")}</p>
              <p className="mt-1 text-xs text-muted-foreground">{t("kgRepEmptyHint")}</p>
            </div>
          ) : (
            <div className="overflow-x-auto rounded-2xl bg-card">
              <table className="w-full min-w-[560px] text-sm">
                <thead>
                  <tr className="border-b border-border">
                    <th className={th}>{t("kgRepColVehicle")}</th>
                    <th className={`${th} text-right`}>{t("kgRepColKm")}</th>
                    <th className={`${th} text-right`}>{t("kgRepColMax")}</th>
                    <th className={`${th} text-right`}>{t("kgRepColAvg")}</th>
                    <th className={`${th} text-right`}>{t("kgRepColHours")}</th>
                    <th className={`${th} text-right`}>{t("kgRepColFuel")}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => {
                    // «Нет в автопарке» — veh_N не сшит с машиной этой организации (или точки нет вовсе).
                    const known = result.inFleet.includes(r.vehicleId);
                    return (
                      <tr key={r.vehicleId} className="border-b border-border/60">
                        <td className={`${td} font-medium`}>
                          {onShowVehicle && canShow(r.vehicleId) ? (
                            <button type="button" className="text-left underline decoration-foreground/30 underline-offset-2" onClick={() => onShowVehicle(r.vehicleId)}>
                              {plateOf(r.vehicleId)}
                            </button>
                          ) : (
                            <span>{plateOf(r.vehicleId)}</span>
                          )}
                          {!known && <span className="ml-1.5 rounded-md bg-foreground/10 px-1.5 text-[10.5px] font-normal text-muted-foreground">{t("kgNotInFleet")}</span>}
                        </td>
                        <td className={`${td} text-right font-semibold`}>{num(r.distanceKm, 1)}</td>
                        <td className={`${td} text-right`}>{num(r.maxSpeedKmh)}</td>
                        <td className={`${td} text-right`}>{num(r.averageSpeedKmh)}</td>
                        <td className={`${td} text-right`}>{num(r.engineHours, 1)}</td>
                        <td className={`${td} text-right`}>{num(r.spentFuelLiters, 1)}</td>
                      </tr>
                    );
                  })}
                </tbody>
                <tfoot>
                  <tr className="font-semibold">
                    <td className={td}>{t("kgRepTotal")}</td>
                    <td className={`${td} text-right`}>{num(totals.distanceKm, 1)}</td>
                    <td className={`${td} text-right`}>{num(totals.maxSpeedKmh)}</td>
                    <td className={`${td} text-right`}>{num(totals.averageSpeedKmh)}</td>
                    <td className={`${td} text-right`}>{num(totals.engineHours, 1)}</td>
                    <td className={`${td} text-right`}>{num(totals.spentFuelLiters, 1)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
