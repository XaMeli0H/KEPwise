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
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { stopDriver, vehicleStops, vehicleSummary, vehicleTrack, vehicleTrips } from "@/lib/actions/kepgeo-history";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { dateIn, formatDate, formatDateTime, formatNumber, formatTime } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import {
  durationParts,
  historyFileName,
  CUSTOM_MAX_DAYS,
  stopsCsv,
  trackAllowed,
  tripsCsv,
  tripTotals,
  type HistoryRange,
  type Stop,
  type StopsResult,
  type SummaryResult,
  type TrackResult,
  type TrackPoint,
  type Trip,
  type TripsResult,
  customRange,
  feedRows,
  type FeedRow,
  type StopDriver,
} from "@/lib/telematics/kepgeo-history";
import { AppIcon } from "@/components/ui/app-icon";
import { PeriodPicker, periodChip as chip } from "./period-picker";
import { downloadBlob } from "@/lib/download/client";
import type { StopPin } from "./live-map";

export interface HistoryVehicle {
  plate: string;
  driverName: string | null;
  vehicleId: string | null;
  lat: number;
  lon: number;
  /** Последний замер и последний контакт трекера — для строки «офлайн с …». */
  at: string | null;
  lastUpdateAt: string | null;
  online: boolean | null;
}

// «По порядку» (11.10) — поездки и стоянки одной лентой по времени, по дням: так находят,
// где машина была в 13:00, не сверяя две вкладки. Своего запроса у ленты нет — она
// собирается из тех же поездок и стоянок.
type View = "feed" | "trips" | "stops" | "summary";
type Kind = "track" | Exclude<View, "feed">;
type Slot<T> = { status: "loading" } | { status: "ok"; data: T } | { status: "error"; code: string };
type Slots = {
  track: Partial<Record<HistoryRange, Slot<TrackResult>>>;
  trips: Partial<Record<HistoryRange, Slot<TripsResult>>>;
  stops: Partial<Record<HistoryRange, Slot<StopsResult>>>;
  summary: Partial<Record<HistoryRange, Slot<SummaryResult>>>;
};

const VIEW_LABEL: Record<View, string> = { feed: "kgHistTabFeed", trips: "kgHistTabTrips", stops: "kgHistTabStops", summary: "kgHistTabSummary" };
/** Какие куски нужны виду: лента — поездки и стоянки разом. */
const VIEW_KINDS: Record<View, Exclude<Kind, "track">[]> = { feed: ["trips", "stops"], trips: ["trips"], stops: ["stops"], summary: ["summary"] };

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
  onPin,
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
  /**
   * Метка стоянки на карте (09.12, просьба владельца: «нет точки, где машина стояла»):
   * выбранная стоянка — метка с временем и длительностью, всё остальное — снять.
   */
  onPin?: (pin: StopPin | null) => void;
}) {
  const { t, tf, tError } = useI18n();
  // Сегодня — своими датами, а не пресетом `today`: тот же ключ даёт листание «День»,
  // и возврат стрелкой на сегодня берёт уже загруженное, а не спрашивает провайдера заново.
  const [INITIAL_RANGE] = useState<HistoryRange>(() => customRange(today, today));
  const [range, setRange] = useState<HistoryRange>(INITIAL_RANGE);
  const [view, setView] = useState<View>("feed");
  const [track, setTrack] = useState(true);
  // Выбранный отрезок ленты: на карте остаётся только его часть трека (11.10 — раньше
  // «На карте» у поездки показывало трек всего периода, и поездка в нём терялась).
  const [seg, setSeg] = useState<{ key: string; start: string; end: string } | null>(null);
  /** Подсвеченная строка ленты: поездка с отрезком или место, к которому подъехала карта. */
  const [picked, setPicked] = useState<string | null>(null);
  // Ответственный на стоянке (решение №670): метка встаёт сразу с «P», фото и имя
  // дописываются, когда сервер ответит. Ответ на прежнюю стоянку (нажали следующую или
  // сняли выбор) — выбрасывается по номеру запроса; уже спрошенные моменты помним.
  const pinReq = useRef(0);
  const drivers = useRef(new Map<string, StopDriver | null>());
  const showStop = (pin: StopPin, at: string | null) => {
    const n = ++pinReq.current;
    const known = at ? drivers.current.get(at) : undefined;
    onPin?.(known ? { ...pin, driver: known } : pin);
    if (!at || known !== undefined || canRead === false) return;
    stopDriver(externalId, at)
      .then((d) => {
        drivers.current.set(at, d);
        if (d && n === pinReq.current) onPin?.({ ...pin, driver: d });
      })
      .catch(() => {
        // Не узнали, кто отвечал, — метка остаётся с «P»; повторим при следующем нажатии.
      });
  };
  const clearPick = () => {
    setSeg(null);
    setPicked(null);
    pinReq.current++;
    onPin?.(null);
  };
  // Стартовые запросы помечены «грузится» уже в начальном состоянии — эффект
  // монтирования только шлёт их, синхронного setState в нём нет.
  const active = Boolean(vehicle) && connected && canRead;
  const [slots, setSlots] = useState<Slots>(() =>
    active
      ? { track: { [INITIAL_RANGE]: { status: "loading" as const } }, trips: { [INITIAL_RANGE]: { status: "loading" as const } }, stops: { [INITIAL_RANGE]: { status: "loading" as const } }, summary: {} }
      : { track: {}, trips: {}, stops: {}, summary: {} },
  );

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
    fetchInto("stops", INITIAL_RANGE);
  }, [active, fetchInto, INITIAL_RANGE]);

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
    setRange(r);
    clearPick();
    for (const k of VIEW_KINDS[view]) ensure(k, r);
    if (track) ensure("track", r);
  };
  const onView = (v: View) => {
    setView(v);
    // Отрезок живёт только в ленте: в других видах кнопки «весь трек» нет,
    // и обрезанная линия осталась бы без объяснения.
    clearPick();
    for (const k of VIEW_KINDS[v]) ensure(k, range);
  };
  const onTrack_ = () => {
    const next = !track;
    setTrack(next);
    clearPick();
    if (next) ensure("track", range);
  };

  const time = (iso: string | null) => formatDateTime(iso, timezone, locale);
  const nf = (n: number, digits = 0) => formatNumber(n, locale, digits);
  const dur = (s: number | null) => {
    if (s === null) return "—";
    const { h, m } = durationParts(s);
    return h > 0 ? tf("kgHistDurHm", { h, m }) : tf("kgHistDurM", { m });
  };
  /** Метка стоянки: «Стоянка 17:07–19:08 · 2 ч 1 мин» — адрес карта допишет сама. */
  const stopPin = (lat: number, lon: number, start: string | null, end: string | null, durationS: number | null): StopPin => {
    const hm = (iso: string | null) => (iso ? formatTime(iso, timezone, locale) : "—");
    return { lat, lon, title: `${t("kgHistFeedStop")} ${hm(start)}–${hm(end)} · ${dur(durationS)}` };
  };

  const trackSlot = trackAllowed(range) ? slots.track[range] : undefined;
  const allPoints = track && trackSlot?.status === "ok" ? trackSlot.data.points : null;
  // Отрезок — точки трека между началом и концом выбранной строки. useMemo: карта
  // вписывает трек один раз на массив, новый массив на каждый рендер дёргал бы камеру.
  const trackPoints = useMemo(() => {
    if (!allPoints || !seg) return allPoints;
    const a = Date.parse(seg.start);
    const b = Date.parse(seg.end);
    return allPoints.filter((p) => {
      const at = p.fixTime ? Date.parse(p.fixTime) : NaN;
      return at >= a && at <= b;
    });
  }, [allPoints, seg]);
  // Трек — на общую карту раздела.
  useEffect(() => {
    onTrack(trackPoints);
  }, [trackPoints, onTrack]);
  const viewSlot = view === "feed" ? undefined : slots[view][range];
  const tripsSlot = slots.trips[range];
  const stopsSlot = slots.stops[range];
  const feedStatus =
    tripsSlot?.status === "error" || stopsSlot?.status === "error"
      ? "error"
      : tripsSlot?.status === "ok" && stopsSlot?.status === "ok"
        ? "ok"
        : "loading";

  /** Нажатие на строку ленты: поездка — её отрезок трека, стоянка — точка на карте. */
  const pickRow = (row: FeedRow) => {
    if (picked === row.key) {
      clearPick();
      return;
    }
    setPicked(row.key);
    if (row.kind === "stop" && row.lat !== null && row.lon !== null) showStop(stopPin(row.lat, row.lon, row.start, row.end, row.durationS), row.start);
    else {
      pinReq.current++;
      onPin?.(null);
    }
    // Отрезок — только когда в треке есть хотя бы две точки этой поездки. Иначе (трек
    // выключен, период длиннее 7 дней, поездка без конца, точек в интервале нет) карта
    // подъезжает к началу: пустая линия вместо трека выглядела бы как поломка.
    const a = Date.parse(row.start);
    const b = row.end ? Date.parse(row.end) : NaN;
    const inside =
      row.kind === "trip" && allPoints && Number.isFinite(b)
        ? allPoints.filter((p) => {
            const at = p.fixTime ? Date.parse(p.fixTime) : NaN;
            return at >= a && at <= b;
          }).length
        : 0;
    if (inside >= 2 && row.end) {
      setSeg({ key: row.key, start: row.start, end: row.end });
      return;
    }
    setSeg(null);
    if (row.lat !== null && row.lon !== null) onFocus(row.lat, row.lon);
  };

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
    // Общий путь скачивания: на iPhone с экрана «Домой» — меню «Поделиться» (02.10).
    void downloadBlob(new Blob([csv], { type: "text/csv;charset=utf-8" }), historyFileName(kind, vehicle.plate, range, today));
  };

  const btn = "inline-flex items-center gap-1.5 rounded-full border border-foreground/15 bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-foreground active:scale-95 disabled:opacity-50";

  return (
    <div className="space-y-3 px-1 pt-1">
      {/* Шапка: к списку, госномер, водитель (номер парка людям не показываем, 23.10). */}
      <div>
        <button type="button" onClick={onBack} className="inline-flex items-center gap-1 text-sm text-accent">
          <AppIcon name="chevron" className="size-4 rotate-90" />
          {t("kgHistBackList")}
        </button>
        <h2 className="mt-1 flex items-baseline gap-2 text-lg font-semibold">
          {vehicle?.plate ?? externalId}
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
          {/* Период — общий с событиями; «Трек» стоит в конце ряда и при переносе уходит вправо. */}
          <PeriodPicker
            stepper
            range={range}
            today={today}
            limit={{ days: CUSTOM_MAX_DAYS, code: "kgHistRangeTooLong" }}
            onChange={onRange}
            trailing={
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
            }
          />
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
          <div className="no-scrollbar flex gap-2 overflow-x-auto">
            {(Object.keys(VIEW_LABEL) as View[]).map((v) => (
              <button key={v} type="button" aria-pressed={view === v} className={chip(view === v)} onClick={() => onView(v)}>
                {t(VIEW_LABEL[v])}
              </button>
            ))}
          </div>

          {view === "feed" ? (
            feedStatus === "loading" ? (
              <p className="px-1 text-sm text-muted-foreground">{t("kgHistLoading")}</p>
            ) : feedStatus === "error" ? (
              <Note
                tone="err"
                retry={{
                  label: t("errorBoundaryRetry"),
                  onClick: () => {
                    if (tripsSlot?.status === "error") retry("trips", range);
                    if (stopsSlot?.status === "error") retry("stops", range);
                  },
                }}
              >
                {tError((tripsSlot?.status === "error" ? tripsSlot.code : stopsSlot?.status === "error" ? stopsSlot.code : "error"))}
              </Note>
            ) : (
              <FeedList
                rows={feedRows(
                  tripsSlot?.status === "ok" ? tripsSlot.data.trips : [],
                  stopsSlot?.status === "ok" ? stopsSlot.data.stops : [],
                )}
                timezone={timezone}
                locale={locale}
                picked={picked}
                cut={seg !== null}
                canCut={Boolean(allPoints)}
                onPick={pickRow}
                onWhole={clearPick}
                nf={nf}
                dur={dur}
                t={t}
                tf={tf}
              />
            )
          ) : !viewSlot || viewSlot.status === "loading" ? (
            <p className="px-1 text-sm text-muted-foreground">{t("kgHistLoading")}</p>
          ) : viewSlot.status === "error" ? (
            <Note tone="err" retry={{ label: t("errorBoundaryRetry"), onClick: () => retry(view as Exclude<View, "feed">, range) }}>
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
              onFocus={(s) => {
                if (s.lat === null || s.lon === null) return;
                showStop(stopPin(s.lat, s.lon, s.startTime, s.endTime, s.durationS), s.startTime);
                onFocus(s.lat, s.lon);
              }}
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

function FeedList({
  rows, timezone, locale, picked, cut, canCut, onPick, onWhole, nf, dur, t, tf,
}: {
  rows: FeedRow[];
  timezone: string | null;
  locale: Locale;
  picked: string | null;
  /** На карте сейчас отрезок, а не весь трек — есть что возвращать. */
  cut: boolean;
  /** Трек загружен — нажатие на поездку оставит на карте только её отрезок. */
  canCut: boolean;
  onPick: (row: FeedRow) => void;
  onWhole: () => void;
  nf: (n: number, digits?: number) => string;
  dur: (s: number | null) => string;
  t: T;
  tf: TF;
}) {
  if (rows.length === 0) return <EmptyCard title={t("kgHistNoTrips")} />;
  // Дни — по поясу фирмы; строка относится ко дню своего начала.
  const days: { day: string; rows: FeedRow[] }[] = [];
  for (const r of rows) {
    const day = dateIn(r.start, timezone);
    const last = days[days.length - 1];
    if (last && last.day === day) last.rows.push(r);
    else days.push({ day, rows: [r] });
  }
  const hhmm = (iso: string | null) => (iso ? formatTime(iso, timezone, locale) : "—");
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 px-1">
        <p className="text-xs text-muted-foreground">{canCut ? t("kgHistFeedHint") : ""}</p>
        {cut && (
          <button type="button" className={chip(false)} onClick={onWhole}>
            {t("kgHistWholeTrack")}
          </button>
        )}
      </div>
      {days.map(({ day, rows: list }) => {
        const trips = list.filter((r) => r.kind === "trip");
        const km = trips.reduce((s, r) => s + (r.distanceKm ?? 0), 0);
        const secs = trips.reduce((s, r) => s + (r.durationS ?? 0), 0);
        return (
          <section key={day} className="space-y-1.5">
            <h3 className="flex flex-wrap items-baseline justify-between gap-x-3 px-1 text-sm font-semibold">
              <span>{formatDate(`${day}T12:00:00Z`, "UTC", locale)}</span>
              <span className="font-mono text-[10.5px] font-normal uppercase tracking-[0.08em] text-muted-foreground">
                {tf("kgHistTripsTotal", { n: trips.length, km: nf(km, 1), time: dur(secs) })}
              </span>
            </h3>
            <ul className="space-y-1.5">
              {list.map((r) => {
                const on = picked === r.key;
                return (
                  <li key={r.key}>
                    <button
                      type="button"
                      aria-pressed={on}
                      onClick={() => onPick(r)}
                      className={`w-full rounded-2xl border p-3 text-left text-[13px] ${on ? "border-accent bg-accent/15" : "border-transparent bg-card"} ${r.kind === "stop" ? "text-muted-foreground" : ""}`}
                    >
                      <span className="flex items-baseline justify-between gap-2">
                        <span className={`font-semibold tabular-nums ${r.kind === "trip" ? "text-foreground" : ""}`}>
                          {hhmm(r.start)}–{hhmm(r.end)}
                          <span className="font-normal"> · {t(r.kind === "trip" ? "kgHistFeedDrive" : "kgHistFeedStop")}</span>
                        </span>
                        <span className="shrink-0 text-muted-foreground">
                          {r.kind === "trip" && r.distanceKm !== null ? `${tf("kgHistKm", { v: nf(r.distanceKm, 1) })} · ` : ""}
                          {dur(r.durationS)}
                          {r.liters !== null && r.liters > 0 ? ` · ${tf("kgHistLiters", { v: nf(r.liters, 1) })}` : ""}
                        </span>
                      </span>
                      {(r.place || (r.kind === "stop" && r.lat !== null && r.lon !== null)) && (
                        <span className="mt-0.5 block text-xs text-muted-foreground">
                          {r.place ?? `${nf(r.lat as number, 5)}, ${nf(r.lon as number, 5)}`}
                        </span>
                      )}
                    </button>
                  </li>
                );
              })}
            </ul>
          </section>
        );
      })}
    </div>
  );
}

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
  onFocus: (stop: Stop) => void;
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
              <button type="button" className="mt-1.5 text-xs text-accent underline" onClick={() => onFocus(s)}>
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
