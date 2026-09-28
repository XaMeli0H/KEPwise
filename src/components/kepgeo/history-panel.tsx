"use client";

// История машины KEPgeo (спек 2026-09-26 § 4/§ 7, этап 3): период «Вчера ·
// Сегодня · Этот месяц» или свои даты («Период», владелец 28.09), трек на
// карте, поездки, стоянки, сводка, CSV.
//
// Что здесь держится:
//  - каждый кусок грузится лениво и один раз на период: открыл «Стоянки» —
//    ушёл один запрос, вернулся к «Поездкам» — ничего не ушло (окно `read`
//    провайдера 60/мин на всю фирму, не на человека);
//  - трек за 30 дней провайдер не отдаёт: переключатель гаснет с подсказкой,
//    а поездки, стоянки и сводка живут;
//  - `clampedTo` (история до выдачи трекера фирме) обрезается молча — фразу владелец
//    убрал 28.09; пустой список — словами, не пустотой;
//  - никакого Date.now() в рендере: «сегодня» для имени файла приходит с сервера.
//
// С 27.09 — часть шторки над картой (/kepgeo?history=veh_7), не своя страница:
// трек рисует общая карта раздела (слой `TrackOverlay` в live-map.tsx),
// панель отдаёт его наверх (`onOverlay`), «на карте» — через `onFocus`.
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { vehicleStops, vehicleSummary, vehicleTrack, vehicleTrips } from "@/lib/actions/kepgeo-history";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDateTime, formatNumber } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import {
  durationParts,
  historyFileName,
  HISTORY_RANGES,
  stopsCsv,
  trackAllowed,
  tripsCsv,
  validateCustom,
  shiftDate,
  tripTotals,
  type HistoryPreset,
  type HistoryRange,
  type Stop,
  type StopsResult,
  type SummaryResult,
  type TrackResult,
  type TrackPoint,
  type Trip,
  type TripsResult,
} from "@/lib/telematics/kepgeo-history";
import { AppIcon } from "@/components/ui/app-icon";
import { Button } from "@/components/ui/button";

export interface HistoryVehicle {
  plate: string;
  fleetNumber: string | null;
  driverName: string | null;
  vehicleId: string | null;
  lat: number;
  lon: number;
  /** Последний замер и последний контакт трекера — для строки «офлайн с …». */
  at: string | null;
  lastUpdateAt: string | null;
  online: boolean | null;
}

type View = "trips" | "stops" | "summary";
type Kind = "track" | View;
type Slot<T> = { status: "loading" } | { status: "ok"; data: T } | { status: "error"; code: string };
type Slots = {
  track: Partial<Record<HistoryRange, Slot<TrackResult>>>;
  trips: Partial<Record<HistoryRange, Slot<TripsResult>>>;
  stops: Partial<Record<HistoryRange, Slot<StopsResult>>>;
  summary: Partial<Record<HistoryRange, Slot<SummaryResult>>>;
};

// Слова периода — общие с событиями и отчётами («Этот месяц» — как в «Отчётах»).
const RANGE_LABEL: Record<HistoryPreset, string> = {
  "24h": "kgRange24h",
  "7d": "kgRange7d",
  "30d": "kgHistRange30d",
  today: "today",
  yesterday: "kgHistYesterday",
  month: "kgRepMonth",
};
const VIEW_LABEL: Record<View, string> = { trips: "kgHistTabTrips", stops: "kgHistTabStops", summary: "kgHistTabSummary" };
const INITIAL_RANGE: HistoryRange = "today";
const dateField = "min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm";

export function HistoryPanel({
  locale,
  timezone,
  externalId,
  vehicle,
  connected,
  today,
  canOpenVehicle,
  canRead = true,
  onBack,
  onTrack,
  onFocus,
}: {
  locale: Locale;
  timezone: string | null;
  externalId: string;
  /** null — машины с таким veh_N в точках организации нет. */
  vehicle: HistoryVehicle | null;
  connected: boolean;
  /** Сегодня по поясу фирмы (для имени файла) — с сервера, не Date.now(). */
  today: string;
  canOpenVehicle: boolean;
  /** Можно спрашивать провайдера от имени фирмы (не наблюдатель без сессии поддержки, R1). */
  canRead?: boolean;
  /** «К списку». */
  onBack: () => void;
  /** Точки трека для общей карты; null — трек выключен или ещё не пришёл. */
  onTrack: (points: TrackPoint[] | null) => void;
  /** «На карте» у поездки или стоянки. */
  onFocus: (lat: number, lon: number) => void;
}) {
  const { t, tf, tError } = useI18n();
  const [range, setRange] = useState<HistoryRange>(INITIAL_RANGE);
  const [view, setView] = useState<View>("trips");
  const [track, setTrack] = useState(true);
  // Стартовые запросы помечены «грузится» уже в начальном состоянии — эффект
  // монтирования только шлёт их, синхронного setState в нём нет.
  const active = Boolean(vehicle) && connected && canRead;
  const [slots, setSlots] = useState<Slots>(() =>
    active
      ? { track: { [INITIAL_RANGE]: { status: "loading" as const } }, trips: { [INITIAL_RANGE]: { status: "loading" as const } }, stops: {}, summary: {} }
      : { track: {}, trips: {}, stops: {}, summary: {} },
  );
  // «Период»: форма открыта и её даты — по умолчанию последние 7 дней по дню фирмы.
  const [customOpen, setCustomOpen] = useState(false);
  const [dates, setDates] = useState(() => ({ since: shiftDate(today, -6), until: today }));
  const [dateError, setDateError] = useState<string | null>(null);
  const inFlight = useRef(new Set<string>());

  const fetchInto = useCallback(
    (kind: Kind, r: HistoryRange) => {
      const key = `${kind}:${r}`;
      if (inFlight.current.has(key)) return;
      inFlight.current.add(key);
      const put = (slot: Slot<never> | { status: "ok"; data: unknown }) =>
        setSlots((s) => ({ ...s, [kind]: { ...s[kind], [r]: slot } }));
      (async () => {
        try {
          const data =
            kind === "track"
              ? await vehicleTrack(externalId, r)
              : kind === "trips"
                ? await vehicleTrips(externalId, r)
                : kind === "stops"
                  ? await vehicleStops(externalId, r)
                  : await vehicleSummary(externalId, r);
          put({ status: "ok", data });
        } catch (e) {
          put({ status: "error", code: errorCode(e) ?? "error" });
        } finally {
          inFlight.current.delete(key);
        }
      })();
    },
    [externalId],
  );

  /** Запросить кусок, если его ещё нет: пометка «грузится» — из обработчика, не из эффекта. */
  const ensure = useCallback(
    (kind: Kind, r: HistoryRange) => {
      if (kind === "track" && !trackAllowed(r)) return;
      setSlots((s) => (s[kind][r] ? s : { ...s, [kind]: { ...s[kind], [r]: { status: "loading" } } }));
      fetchInto(kind, r);
    },
    [fetchInto],
  );

  useEffect(() => {
    if (!active) return;
    fetchInto("track", INITIAL_RANGE);
    fetchInto("trips", INITIAL_RANGE);
  }, [active, fetchInto]);

  /**
   * Упавший кусок — заново (аудит 27.09): `ensure` не трогает уже лежащий
   * слот, и ошибка оставалась до смены машины. Здесь слот сбрасывается в
   * «грузится» явно, из обработчика нажатия.
   */
  const retry = (kind: Kind, r: HistoryRange) => {
    setSlots((s) => ({ ...s, [kind]: { ...s[kind], [r]: { status: "loading" } } }));
    fetchInto(kind, r);
  };

  const onRange = (r: HistoryRange) => {
    setCustomOpen(false);
    setDateError(null);
    setRange(r);
    ensure(view, r);
    if (track) ensure("track", r);
  };
  const onCustom = () => {
    const v = validateCustom(dates.since, dates.until, today);
    if (!v.ok) {
      setDateError(t(v.code));
      return;
    }
    setDateError(null);
    setRange(v.range);
    ensure(view, v.range);
    if (track) ensure("track", v.range);
  };
  const onView = (v: View) => {
    setView(v);
    ensure(v, range);
  };
  const onTrack_ = () => {
    const next = !track;
    setTrack(next);
    if (next) ensure("track", range);
  };

  const time = (iso: string | null) => formatDateTime(iso, timezone, locale);
  const nf = (n: number, digits = 0) => formatNumber(n, locale, digits);
  const dur = (s: number | null) => {
    if (s === null) return "—";
    const { h, m } = durationParts(s);
    return h > 0 ? tf("kgHistDurHm", { h, m }) : tf("kgHistDurM", { m });
  };

  const trackSlot = trackAllowed(range) ? slots.track[range] : undefined;
  const trackPoints = track && trackSlot?.status === "ok" ? trackSlot.data.points : null;
  // Трек — на общую карту раздела.
  useEffect(() => {
    onTrack(trackPoints);
  }, [trackPoints, onTrack]);
  const viewSlot = slots[view][range];

  const buildCsv = (kind: "trips" | "stops"): string | null => {
    if (kind === "trips") {
      const slot = slots.trips[range];
      if (slot?.status !== "ok") return null;
      return tripsCsv(slot.data.trips, {
        locale,
        time,
        labels: {
          sheet: t("kgHistTabTrips"), start: t("kgHistColStart"), end: t("kgHistColEnd"), durationMin: t("kgHistColDurationMin"), distanceKm: t("kgHistColDistanceKm"),
          avgKmh: t("kgHistColAvgKmh"), maxKmh: t("kgHistColMaxKmh"), fuelL: t("kgHistColFuelL"), from: t("kgHistColFrom"), to: t("kgHistColTo"),
          startLat: `${t("kgHistColStart")} · ${t("kgHistColLat")}`, startLon: `${t("kgHistColStart")} · ${t("kgHistColLon")}`,
          endLat: `${t("kgHistColEnd")} · ${t("kgHistColLat")}`, endLon: `${t("kgHistColEnd")} · ${t("kgHistColLon")}`,
        },
      });
    }
    const slot = slots.stops[range];
    if (slot?.status !== "ok") return null;
    return stopsCsv(slot.data.stops, {
      locale,
      time,
      labels: {
        sheet: t("kgHistTabStops"), start: t("kgHistColStart"), end: t("kgHistColEnd"), durationMin: t("kgHistColDurationMin"), place: t("kgHistColPlace"),
        lat: t("kgHistColLat"), lon: t("kgHistColLon"), engineHours: t("kgHistColEngineH"), fuelL: t("kgHistColFuelL"),
      },
    });
  };

  // Файл собирается в браузере: сервер уже отдал строки, второй запрос к
  // провайдеру ради того же списка тратил бы окно `read` фирмы впустую.
  const download = (kind: "trips" | "stops") => {
    if (!vehicle) return;
    const csv = buildCsv(kind);
    if (csv === null) return;
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv;charset=utf-8" }));
    const a = document.createElement("a");
    a.href = url;
    a.download = historyFileName(kind, vehicle.plate, range, today);
    a.click();
    URL.revokeObjectURL(url);
  };

  const chip = (on: boolean) =>
    `inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] ${on ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"}`;
  const btn = "inline-flex items-center gap-1.5 rounded-full border border-foreground/15 bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-foreground active:scale-95 disabled:opacity-50";

  return (
    <div className="space-y-3 px-1 pt-1">
      {/* Шапка: к списку, номер, парк-номер, водитель. */}
      <div>
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-accent">
          <AppIcon name="chevron" className="size-4 rotate-90" />
          {t("kgHistBackList")}
        </button>
        <h2 className="mt-1 flex items-baseline gap-2 text-lg font-semibold">
          {vehicle?.plate ?? externalId}
          {vehicle?.fleetNumber && <span className="rounded-md border border-foreground/15 px-1.5 font-mono text-[10.5px] text-muted-foreground">{vehicle.fleetNumber}</span>}
        </h2>
        <p className="text-sm text-muted-foreground">
          {t("kgHistTitle")}
          {vehicle?.driverName ? ` · ${vehicle.driverName}` : ""}
        </p>
      </div>

      {!connected ? (
        <EmptyCard title={t("kgNotConnectedTitle")} />
      ) : !vehicle ? (
        <EmptyCard title={t("kgHistNotFound")} />
      ) : !canRead ? (
        <EmptyCard title={t("kgObserverSupportOnly")} />
      ) : (
        <>
          {/* Период и трек на карте (трек рисует карта над шторкой). */}
          {/* С «Периодом» ряд не влезает в телефон: переносится, «Трек» уходит вправо второй строкой. */}
          <div className="flex flex-wrap gap-2">
            {HISTORY_RANGES.map((r) => (
              <button key={r} type="button" aria-pressed={!customOpen && range === r} className={chip(!customOpen && range === r)} onClick={() => onRange(r)}>
                {t(RANGE_LABEL[r])}
              </button>
            ))}
            <button type="button" aria-pressed={customOpen} className={chip(customOpen)} onClick={() => setCustomOpen(true)}>
              {t("kgHistPeriod")}
            </button>
            <button
              type="button"
              aria-pressed={track && trackAllowed(range)}
              disabled={!trackAllowed(range)}
              onClick={onTrack_}
              className={`${chip(track && trackAllowed(range))} ml-auto disabled:opacity-50`}
            >
              <i className={`size-2 rounded-full ${track && trackAllowed(range) ? "bg-success" : "bg-border"}`} />
              {t("kgHistTrack")}
              {trackPoints && <span className="text-muted-foreground">· {tf("kgHistPoints", { n: trackPoints.length })}</span>}
            </button>
          </div>
          {customOpen && (
            <form
              className="flex flex-wrap items-end gap-2 rounded-2xl bg-card p-3"
              onSubmit={(e) => {
                e.preventDefault();
                onCustom();
              }}
            >
              <label className="min-w-32 flex-1 space-y-1">
                <span className="text-xs text-muted-foreground">{t("kgRepFrom")}</span>
                <input type="date" name="since" value={dates.since} max={dates.until || today} onChange={(e) => setDates((d) => ({ ...d, since: e.target.value }))} className={dateField} required />
              </label>
              <label className="min-w-32 flex-1 space-y-1">
                <span className="text-xs text-muted-foreground">{t("kgRepTo")}</span>
                <input type="date" name="until" value={dates.until} min={dates.since || undefined} max={today} onChange={(e) => setDates((d) => ({ ...d, until: e.target.value }))} className={dateField} required />
              </label>
              <Button type="submit">{t("kgRepShow")}</Button>
              {dateError && <p role="alert" className="w-full text-xs text-warning">{dateError}</p>}
            </form>
          )}
          {track && trackAllowed(range) && trackSlot?.status === "loading" && <p className="px-1 text-xs text-muted-foreground">{t("kgHistLoading")}</p>}
          {!trackAllowed(range) && <p className="text-xs text-muted-foreground">{t("kgHistTrackMax")}</p>}
          {track && trackSlot?.status === "error" && (
            <Note tone="err" retry={{ label: t("errorBoundaryRetry"), onClick: () => retry("track", range) }}>
              {tError(trackSlot.code)}
            </Note>
          )}
          {track && trackSlot?.status === "ok" && trackSlot.data.points.length === 0 && <p className="text-xs text-muted-foreground">{t("kgHistNoTrack")}</p>}

          {/* Трекер молчит — серой строкой, без «офлайн» (решение владельца 28.09: на стоянке
              FMC150 не пишет по замыслу, и тревога была ложной). Зажим истории по дате выдачи
              трекера фирме молча: данные прежней фирмы не показываем, а фразу «до этого трекер
              был у другой фирмы» владелец убрал (28.09). */}
          {vehicle.online === false && (
            <p className="text-xs text-muted-foreground">{tf("kgHistLastData", { time: time(vehicle.lastUpdateAt ?? vehicle.at) })}</p>
          )}

          {/* Вид: поездки, стоянки, сводка. */}
          <div className="flex gap-2 overflow-x-auto [scrollbar-width:none]">
            {(Object.keys(VIEW_LABEL) as View[]).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)} onClick={() => onView(v)}>
                {t(VIEW_LABEL[v])}
              </button>
            ))}
          </div>

          {!viewSlot || viewSlot.status === "loading" ? (
            <p className="px-1 text-sm text-muted-foreground">{t("kgHistLoading")}</p>
          ) : viewSlot.status === "error" ? (
            <Note tone="err" retry={{ label: t("errorBoundaryRetry"), onClick: () => retry(view, range) }}>
              {tError(viewSlot.code)}
            </Note>
          ) : view === "trips" ? (
            <TripsList
              trips={(viewSlot.data as TripsResult).trips}
              time={time}
              nf={nf}
              dur={dur}
              t={t}
              tf={tf}
              btn={btn}
              onFocus={onFocus}
              onCsv={() => download("trips")}
            />
          ) : view === "stops" ? (
            <StopsList
              stops={(viewSlot.data as StopsResult).stops}
              time={time}
              nf={nf}
              dur={dur}
              t={t}
              btn={btn}
              onFocus={onFocus}
              onCsv={() => download("stops")}
            />
          ) : (
            <SummaryCard summary={(viewSlot.data as SummaryResult).summary} time={time} nf={nf} t={t} tf={tf} />
          )}

          {canOpenVehicle && vehicle.vehicleId && (
            <Link href={`/fleet/${vehicle.vehicleId}`} prefetch={false} className="inline-block text-sm text-accent underline">
              {t("kgOpenVehicle")}
            </Link>
          )}
        </>
      )}
    </div>
  );
}

type T = (k: string) => string;
type TF = (k: string, p: Record<string, string | number>) => string;

function TripsList({
  trips, time, nf, dur, t, tf, btn, onFocus, onCsv,
}: {
  trips: Trip[];
  time: (iso: string | null) => string;
  nf: (n: number, digits?: number) => string;
  dur: (s: number | null) => string;
  t: T;
  tf: TF;
  btn: string;
  onFocus: (lat: number, lon: number) => void;
  onCsv: () => void;
}) {
  if (trips.length === 0) return <EmptyCard title={t("kgHistNoTrips")} />;
  const total = tripTotals(trips);
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
          {tf("kgHistTripsTotal", { n: total.count, km: nf(total.distanceKm, 1), time: dur(total.durationS) })}
        </p>
        <button type="button" className={btn} onClick={onCsv}>
          <AppIcon name="download" className="size-4" />
          {t("kgHistCsv")}
        </button>
      </div>
      <ul className="space-y-2">
        {trips.map((tr, i) => (
          <li key={`${tr.startTime ?? i}-${i}`} className="bg-card rounded-2xl p-3 text-[13px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold text-foreground">
                {time(tr.startTime)} → {tr.endTime ? formatTail(time(tr.startTime), time(tr.endTime)) : "—"}
              </span>
              <span className="shrink-0 text-muted-foreground">{dur(tr.durationS)}</span>
            </div>
            <p className="mt-0.5 text-foreground">
              {tr.distanceKm !== null ? tf("kgHistKm", { v: nf(tr.distanceKm, 1) }) : "—"}
              <span className="text-muted-foreground">
                {" · "}
                {t("kgHistColAvg")} {tr.averageSpeedKmh !== null ? tf("kgSpeed", { v: nf(tr.averageSpeedKmh) }) : "—"}
                {" · "}
                {t("kgHistColMax")} {tr.maxSpeedKmh !== null ? tf("kgSpeed", { v: nf(tr.maxSpeedKmh) }) : "—"}
                {tr.spentFuelLiters !== null && tr.spentFuelLiters > 0 ? ` · ${tf("kgHistLiters", { v: nf(tr.spentFuelLiters, 1) })}` : ""}
              </span>
            </p>
            {(tr.startAddress || tr.endAddress) && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {tr.startAddress ?? "—"} → {tr.endAddress ?? "—"}
              </p>
            )}
            {tr.startLat !== null && tr.startLon !== null && (
              <button type="button" className="mt-1.5 text-xs text-accent underline" onClick={() => onFocus(tr.startLat as number, tr.startLon as number)}>
                {t("kgHistOnMap")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/** «26.09.2026, 08:10 → 09:40»: дата у конца не повторяется, если день тот же. */
function formatTail(start: string, end: string): string {
  const cut = start.lastIndexOf(" ");
  const sameDay = cut > 0 && end.startsWith(start.slice(0, cut));
  return sameDay ? end.slice(cut + 1) : end;
}

function StopsList({
  stops, time, nf, dur, t, btn, onFocus, onCsv,
}: {
  stops: Stop[];
  time: (iso: string | null) => string;
  nf: (n: number, digits?: number) => string;
  dur: (s: number | null) => string;
  t: T;
  btn: string;
  onFocus: (lat: number, lon: number) => void;
  onCsv: () => void;
}) {
  if (stops.length === 0) return <EmptyCard title={t("kgHistNoStops")} />;
  return (
    <div className="space-y-2">
      <div className="flex items-center justify-end px-1">
        <button type="button" className={btn} onClick={onCsv}>
          <AppIcon name="download" className="size-4" />
          {t("kgHistCsv")}
        </button>
      </div>
      <ul className="space-y-2">
        {stops.map((s, i) => (
          <li key={`${s.startTime ?? i}-${i}`} className="bg-card rounded-2xl p-3 text-[13px]">
            <div className="flex items-baseline justify-between gap-2">
              <span className="font-semibold text-foreground">
                {time(s.startTime)} → {s.endTime ? formatTail(time(s.startTime), time(s.endTime)) : "—"}
              </span>
              <span className="shrink-0 text-muted-foreground">{dur(s.durationS)}</span>
            </div>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {s.address ?? (s.lat !== null && s.lon !== null ? `${nf(s.lat, 5)}, ${nf(s.lon, 5)}` : "—")}
            </p>
            {s.lat !== null && s.lon !== null && (
              <button type="button" className="mt-1.5 text-xs text-accent underline" onClick={() => onFocus(s.lat as number, s.lon as number)}>
                {t("kgHistOnMap")}
              </button>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function SummaryCard({
  summary, time, nf, t, tf,
}: {
  summary: SummaryResult["summary"];
  time: (iso: string | null) => string;
  nf: (n: number, digits?: number) => string;
  t: T;
  tf: TF;
}) {
  if (!summary) return <EmptyCard title={t("kgHistNoSummary")} />;
  const dash = "—";
  return (
    <dl className="bg-card grid grid-cols-2 gap-x-3 gap-y-2 rounded-2xl p-3 text-[13px]">
      <Row label={t("kgHistPeriod")} value={summary.startTime && summary.endTime ? `${time(summary.startTime)} → ${formatTail(time(summary.startTime), time(summary.endTime))}` : dash} wide />
      <Row label={t("kgHistColDistance")} value={summary.distanceKm !== null ? tf("kgHistKm", { v: nf(summary.distanceKm, 1) }) : dash} />
      <Row label={t("kgHistColEngine")} value={summary.engineHours !== null ? tf("kgHistEngineHours", { h: nf(summary.engineHours, 1) }) : dash} />
      <Row label={t("kgHistColAvg")} value={summary.averageSpeedKmh !== null ? tf("kgSpeed", { v: nf(summary.averageSpeedKmh) }) : dash} />
      <Row label={t("kgHistColMax")} value={summary.maxSpeedKmh !== null ? tf("kgSpeed", { v: nf(summary.maxSpeedKmh) }) : dash} />
      <Row label={t("kgHistColFuel")} value={summary.spentFuelLiters !== null ? tf("kgHistLiters", { v: nf(summary.spentFuelLiters, 1) }) : dash} />
    </dl>
  );
}

function Row({ label, value, wide }: { label: string; value: string; wide?: boolean }) {
  return (
    <div className={`min-w-0 ${wide ? "col-span-2" : ""}`}>
      <dt className="text-[10.5px] uppercase tracking-[0.06em] text-muted-foreground">{label}</dt>
      <dd className="text-foreground">{value}</dd>
    </div>
  );
}

function Note({ tone, children, retry }: { tone: "warn" | "err"; children: React.ReactNode; retry?: { label: string; onClick: () => void } }) {
  return (
    <p className={`rounded-xl border px-3 py-2 text-xs text-foreground ${tone === "err" ? "border-danger/40 bg-danger/10" : "border-warning/40 bg-warning/10"}`}>
      {children}
      {retry && (
        <>
          {" "}
          <button type="button" className="font-medium underline underline-offset-2" onClick={retry.onClick}>
            {retry.label}
          </button>
        </>
      )}
    </p>
  );
}

function EmptyCard({ title }: { title: string }) {
  return (
    <div className="bg-card rounded-2xl p-4 text-center">
      <p className="text-sm font-medium">{title}</p>
    </div>
  );
}
