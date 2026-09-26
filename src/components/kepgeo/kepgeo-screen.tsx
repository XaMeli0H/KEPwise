"use client";

// Экран карты KEPgeo: карта во весь экран, поверх — пометка свежести и две
// круглые кнопки, снизу — шторка с чипами, поиском и списком (макет 24.09,
// структура «Отделений» Nova Poshta в нашем дизайне).
//
// Данные приходят с сервера готовыми (`MapData`), экран их только фильтрует и
// показывает. Обновление: раз в 60 с `router.refresh()`, пока вкладка видима;
// кнопка — server action с кулдауном 20 с на фирму.
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState, useTransition } from "react";
import { refreshPositionsNow } from "@/lib/actions/kepgeo";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import type { Locale } from "@/lib/i18n/locales";
import { agoParts } from "@/lib/telematics/ago";
import { whenLabel } from "@/lib/telematics/when";
import type { MapData, MapPoint, MapPointState } from "@/lib/telematics/map";
import type { KepgeoStatus } from "@/lib/telematics/positions-query";
import { AppIcon } from "@/components/ui/app-icon";
import { VehicleSheet } from "./vehicle-sheet";

// MapLibre трогает window: только на клиенте, и не в первом байте страницы.
const LiveMap = dynamic(() => import("./live-map").then((m) => m.LiveMap), {
  ssr: false,
  loading: () => null,
});

const AUTO_REFRESH_MS = 60_000;
/** Синк старше этого — жёлтая строка «данные не обновлялись с …». */
const SYNC_STALE_MS = 3 * 60_000;

type Filter = "all" | MapPointState | "none";
type Detent = "peek" | "half" | "full";

const CHIP_DOT: Record<Exclude<Filter, "all">, string> = {
  moving: "bg-success",
  parked: "bg-blue-500",
  stale: "bg-warning",
  none: "bg-border",
};

export function KepgeoScreen({
  locale,
  timezone,
  status,
  map,
  isEditor,
  readOnly,
  canRefresh,
  canCommand,
  canUnblock,
  canOpenVehicle,
  isDepot,
}: {
  locale: Locale;
  timezone: string | null;
  status: KepgeoStatus;
  map: MapData;
  /**
   * «Телематика: изменять» + подписка пишет (R2): только он может что-то
   * сделать в настройках подключения — ему подсказка «Подключи в Настройки →
   * Телематика» и сырой текст провайдера; остальным — «спроси администратора».
   */
  isEditor: boolean;
  readOnly: boolean;
  /** Не наблюдатель без сессии поддержки: обновление и запросы листа к провайдеру. */
  canRefresh: boolean;
  /** «KEPgeo: изменять» + подписка пишет: команды в листе машины (183). */
  canCommand: boolean;
  /** «KEPgeo: изменять» без биллинга: только «Разблокировать» (решение 9). */
  canUnblock: boolean;
  /** Есть право открыть карточку машины (автопарк или мастерская) — иначе ссылку не рисуем. */
  canOpenVehicle: boolean;
  /** Активная организация — депо: пустая карта объясняется локацией, а не провайдером. */
  isDepot: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const router = useRouter();
  const [filter, setFilter] = useState<Filter>("all");
  const [query, setQuery] = useState("");
  const [picked, setPicked] = useState<string | null>(null);
  const [detent, setDetent] = useState<Detent>("half");
  const [locateAt, setLocateAt] = useState<{ lat: number; lon: number; at: number } | null>(null);
  const [tick, setTick] = useState(() => Date.now());
  const [note, setNote] = useState<string | null>(null);
  // Свежесть считаем часами сервера: телефон с часами «+4 мин» иначе всегда
  // видел жёлтую «не обновлялись», а с «−4 мин» — «только что» при мёртвом
  // кроне. Смещение переякоривается каждым обновлением страницы.
  // Запоминаем, при каком тике часов пришло серверное «сейчас» (паттерн React
  // «состояние из пропсов» — без эффекта и без Date.now() в рендере); дальше
  // идём от него: now = serverNow + (сколько тиков прошло с получения).
  const [seen, setSeen] = useState({ serverNow: status.serverNow, tick });
  if (seen.serverNow !== status.serverNow) setSeen({ serverNow: status.serverNow, tick });
  const serverNow = Date.parse(seen.serverNow);
  const now = Number.isNaN(serverNow) ? tick : serverNow + (tick - seen.tick);
  const [refreshing, startRefresh] = useTransition();
  const listRef = useRef<HTMLDivElement>(null);

  // Часы экрана: давность «обновлено N с назад» тикает без запросов.
  useEffect(() => {
    const id = setInterval(() => setTick(Date.now()), 5_000);
    return () => clearInterval(id);
  }, []);

  // Автообновление раз в минуту, только пока вкладка видима: кто держит
  // приложение открытым в фоне, не стоит серверу ничего.
  useEffect(() => {
    const tick = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    const id = setInterval(tick, AUTO_REFRESH_MS);
    document.addEventListener("visibilitychange", tick);
    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", tick);
    };
  }, [router]);

  const onRefresh = () => {
    startRefresh(async () => {
      try {
        const r = await refreshPositionsNow();
        setNote(!r.ok ? (r.message ?? t("kgSyncFirstFailed")) : null);
      } catch (e) {
        // Код отказа (право, подписка, сессия) переводится; голое «Ошибка» —
        // единственный такой catch в проекте был здесь (прогон 25.09).
        setNote(tError(errorCode(e)));
      }
      router.refresh();
    });
  };

  const onLocate = () => {
    if (!("geolocation" in navigator)) return;
    navigator.geolocation.getCurrentPosition(
      (pos) => setLocateAt({ lat: pos.coords.latitude, lon: pos.coords.longitude, at: Date.now() }),
      () => {},
      { enableHighAccuracy: true, timeout: 8_000 },
    );
  };

  const onPick = useCallback((externalId: string) => {
    setPicked((cur) => (cur === externalId ? null : externalId));
    setDetent((d) => (d === "full" ? "half" : d));
    // Список прокручивается к строке — нажали маркер, строка должна быть видна.
    requestAnimationFrame(() => {
      listRef.current?.querySelector<HTMLElement>(`[data-id="${CSS.escape(externalId)}"]`)?.scrollIntoView({ block: "nearest", behavior: "smooth" });
    });
  }, []);

  const q = query.trim().toLowerCase();
  const matches = (plate: string, driver: string | null) =>
    !q || plate.toLowerCase().includes(q) || (driver ?? "").toLowerCase().includes(q);

  const points = useMemo(
    () => map.points.filter((p) => filter !== "none" && (filter === "all" || filter === p.state) && matches(p.plate, p.driverName)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map.points, filter, q],
  );
  // До первого удачного обмена «без трекера» — не диагноз, а отсутствие
  // данных: список и счётчик появляются только после первого синка.
  const firstSyncPending = status.connected && !status.syncedAt;
  const without = useMemo(
    () =>
      !firstSyncPending && (filter === "all" || filter === "none")
        ? map.withoutPosition.filter((w) => matches(w.vehicle.plate_number, w.vehicle.driver_name))
        : [],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [map.withoutPosition, filter, q, firstSyncPending],
  );
  const counts = {
    all: map.points.length,
    matched: map.points.filter((p) => !p.unmatched).length,
    moving: map.points.filter((p) => p.state === "moving" && !p.unmatched).length,
    parked: map.points.filter((p) => p.state === "parked" && !p.unmatched).length,
    stale: map.points.filter((p) => p.state === "stale" && !p.unmatched).length,
    none: firstSyncPending ? 0 : map.withoutPosition.length,
  };
  const filtered = Boolean(q) || filter !== "all";

  const ago = agoParts(status.syncedAt, new Date(now));
  const syncStale = status.syncedAt !== null && now - Date.parse(status.syncedAt) > SYNC_STALE_MS;
  // «с 14:20» только сегодня; вчера — «чт 14:20», дальше — дата (прогон 25.09).
  const time = (iso: string | null) => whenLabel(iso, new Date(now), timezone, locale);

  const chips: { key: Filter; label: string; n: number }[] = [
    { key: "all", label: t("all"), n: counts.all },
    { key: "moving", label: t("kgChipMoving"), n: counts.moving },
    { key: "parked", label: t("kgChipParked"), n: counts.parked },
    { key: "stale", label: t("kgChipStale"), n: counts.stale },
    { key: "none", label: t("kgChipNone"), n: counts.none },
  ];

  return (
    // Оболочка на /kepgeo отдаёт main без полей и колонкой на всю высоту
    // (app-shell.tsx, fullBleed): плашки «Что нового» и праздников остаются
    // сверху в потоке, карта занимает всё, что под ними. Размеры шторки — в
    // процентах от этой области, а не в пикселях: с плашкой места меньше.
    <div className="relative min-h-0 flex-1 overflow-hidden">
      <div className="absolute inset-0 bg-background">
        {status.connected && <LiveMap points={points} picked={picked} onPick={onPick} locateAt={locateAt} />}
      </div>

      {/* Свежесть — одна пилюля сверху по центру. */}
      {/* top-11: под строкой атрибуции OSM в левом верхнем углу карты. */}
      <div className="pointer-events-none absolute inset-x-0 top-11 z-[5] flex justify-center px-4">
        <span className="bg-card inline-flex max-w-full items-center gap-2 rounded-full px-3 py-1 text-[11.5px] text-muted-foreground">
          {!status.connected ? (
            <span className="truncate">{t("kgNotConnectedTitle")}</span>
          ) : status.status === "error" ? (
            <>
              <i className="size-[7px] shrink-0 rounded-full bg-danger" />
              {/* Якорь «с …» — последний успех: время последней попытки при кроне
                  раз в минуту всегда «минуту назад» и врало бы о давности точек. */}
              {/* Причина отказа провайдера — словами всем (§ 8): «отключён», «срок
                  истёк», «ключ отозван» — не «не удалось обновить». */}
              <span className="truncate">
                {status.denied === "disabled"
                  ? t("kgRoomDisabled")
                  : status.denied === "expired"
                    ? t("kgRoomExpired")
                    : status.denied === "key"
                      ? t("kgKeyRevoked")
                      : status.syncedAt
                        ? tf("kgSyncFailedSince", { time: time(status.syncedAt) })
                        : t("kgSyncFirstFailed")}
              </span>
            </>
          ) : status.syncedAt ? (
            <>
              <i className={`size-[7px] shrink-0 rounded-full ${syncStale ? "bg-warning" : "bg-success"}`} />
              <span className="truncate">
                {syncStale ? tf("kgStaleSync", { time: time(status.syncedAt) }) : tf("kgUpdatedAgo", { ago: ago ? tf(ago.key, { n: ago.n }) : "" })}
              </span>
            </>
          ) : (
            <span className="truncate">{t("kgWaitingFirst")}</span>
          )}
        </span>
      </div>

      {/* Круглые кнопки: обновить, где я. */}
      <div className="absolute right-3 z-[5] flex flex-col gap-2" style={{ bottom: `calc(${detentBottom(detent)}% + 12px)` }}>
        {canRefresh && status.connected && !readOnly && (
          <button
            type="button"
            onClick={onRefresh}
            disabled={refreshing}
            aria-label={t("kgRefresh")}
            className="bg-card grid size-11 place-items-center rounded-full text-foreground active:scale-95 disabled:opacity-60"
          >
            <AppIcon name="refresh" className={`size-5 ${refreshing ? "animate-spin" : ""}`} />
          </button>
        )}
        <button type="button" onClick={onLocate} aria-label={t("kgLocate")} className="bg-card grid size-11 place-items-center rounded-full text-foreground active:scale-95">
          <AppIcon name="target" className="size-5" />
        </button>
      </div>

      {/* Шторка. */}
      <section
        className="app-sheet absolute inset-x-0 bottom-0 z-[6] flex flex-col rounded-t-3xl transition-[height] duration-300"
        style={{ height: `${detentBottom(detent)}%` }}
        aria-label={t("kepgeoNav")}
      >
        <button
          type="button"
          className="shrink-0 py-2.5"
          aria-label={detent === "full" ? "▾" : "▴"}
          onClick={() => setDetent((d) => (d === "peek" ? "half" : d === "half" ? "full" : "peek"))}
        >
          <span className="mx-auto block h-1 w-11 rounded-full bg-foreground/25" />
        </button>

        {(readOnly || note || (isEditor && status.message && status.status === "error")) && (
          <p className="mx-4 mb-2 shrink-0 rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
            {readOnly ? t("kgReadOnly") : (note ?? status.message)}
          </p>
        )}

        {status.connected && (
        <>
        <div className="flex shrink-0 gap-2 overflow-x-auto px-4 pb-2.5 [scrollbar-width:none]">
          {chips.map((c) => (
            <button
              key={c.key}
              type="button"
              aria-pressed={filter === c.key}
              onClick={() => setFilter(c.key)}
              className={`inline-flex shrink-0 items-center gap-2 whitespace-nowrap rounded-full border px-3 py-1.5 text-[13px] ${
                filter === c.key ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"
              }`}
            >
              {c.key !== "all" && <i className={`size-2 rounded-full ${CHIP_DOT[c.key]}`} />}
              {c.label} <b className="tabular-nums font-semibold">{c.n}</b>
            </button>
          ))}
          {/* Лента событий (этап 4) — вход рядом с чипами, той же формы. */}
          <Link
            href="/kepgeo/events"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-muted-foreground"
          >
            <AppIcon name="bell" className="size-3.5" />
            {t("kgEventsTitle")}
          </Link>
          {/* Зоны и отчёты (этап 5) — те же пилюли-ссылки. */}
          <Link
            href="/kepgeo/zones"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-muted-foreground"
          >
            <AppIcon name="target" className="size-3.5" />
            {t("kgTabZones")}
          </Link>
          <Link
            href="/kepgeo/reports"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-muted-foreground"
          >
            <AppIcon name="chart" className="size-3.5" />
            {t("kgTabReports")}
          </Link>
          {/* Журнал команд (стыки 26.09) — у журнала появился экран. */}
          <Link
            href="/kepgeo/journal"
            prefetch={false}
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-transparent bg-foreground/[0.07] px-3 py-1.5 text-[13px] text-muted-foreground"
          >
            <AppIcon name="list" className="size-3.5" />
            {t("kgTabJournal")}
          </Link>
        </div>

        <label className="mx-4 mb-2.5 flex shrink-0 items-center gap-2 rounded-2xl border border-foreground/15 bg-background/55 px-3 py-2 text-sm text-muted-foreground">
          <AppIcon name="search" className="size-4 shrink-0" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t("kgSearchPlaceholder")}
            autoComplete="off"
            className="min-w-0 flex-1 bg-transparent text-foreground outline-none placeholder:text-muted-foreground"
          />
        </label>

        {!firstSyncPending && (
          <p className="shrink-0 px-4 pb-1.5 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
            {tf("kgCount", { n: counts.matched, m: counts.none })}
          </p>
        )}
        </>
        )}

        <div ref={listRef} className="flex-1 space-y-2 overflow-y-auto px-3 pb-5 [scrollbar-width:none]">
          {/* Пустые состояния — словами и без противоречий (прогон 25.09):
              «не подключено» достижимо (гейт страницы — флаг, не подключение),
              упавший первый синк не выглядит как ожидание, депо не обвиняет
              провайдера, а поиск и чипы с нулём говорят, что нашли ноль. */}
          {!status.connected ? (
            <EmptyCard title={t("kgNotConnectedTitle")} text={isEditor ? t("kgNotConnectedAdmin") : t("kgNotConnectedAsk")}>
              {isEditor && (
                <Link href="/settings/telematics" prefetch={false} className="mt-2 inline-block text-sm text-accent underline">
                  {t("kgSettingsLink")}
                </Link>
              )}
            </EmptyCard>
          ) : status.status === "error" && !status.syncedAt ? (
            <EmptyCard title={t("kgSyncFirstFailed")} text={isEditor ? (status.message ?? undefined) : t("kgNotConnectedAsk")}>
              {isEditor && (
                <Link href="/settings/telematics" prefetch={false} className="mt-2 inline-block text-sm text-accent underline">
                  {t("kgSettingsLink")}
                </Link>
              )}
            </EmptyCard>
          ) : map.points.length === 0 && map.withoutPosition.length === 0 ? (
            <EmptyCard title={t("noVehicles")} />
          ) : firstSyncPending ? (
            <EmptyCard title={t("kgWaitingFirst")} />
          ) : map.points.length === 0 && status.status === "ok" ? (
            <EmptyCard title={t(isDepot ? "kgNoPointsHere" : "kgNoPoints")} text={isEditor ? (status.message ?? undefined) : undefined} />
          ) : filtered && points.length === 0 && without.length === 0 ? (
            <EmptyCard title={t(q ? "nothingFound" : "kgChipEmpty")} />
          ) : null}

          {status.connected && points.map((p) => (
            <PointRow
              key={p.externalId}
              p={p}
              picked={picked === p.externalId}
              onPick={onPick}
              time={time}
              t={t}
              tf={tf}
              now={now}
              canOpenVehicle={canOpenVehicle}
              canCommand={canCommand}
              canUnblock={canUnblock}
              readOnly={readOnly}
              canQuery={canRefresh}
            />
          ))}

          {status.connected && without.length > 0 && (filter === "all" || filter === "none") && (
            <p className="px-1 pt-2 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">{t("kgChipNone")}</p>
          )}
          {status.connected && without.map((w) => (
            <div key={w.vehicle.id} className="bg-card rounded-2xl p-3 opacity-70">
              <div className="flex items-baseline gap-2">
                <span className="text-[15.5px] font-semibold">{w.vehicle.plate_number}</span>
                {w.vehicle.fleet_number && <span className="rounded-md border border-foreground/15 px-1.5 font-mono text-[10.5px] text-muted-foreground">{w.vehicle.fleet_number}</span>}
              </div>
              <p className="text-xs text-muted-foreground">
                {w.reason === "fleet_dup" ? t("kgFleetDup") : t("kgNoTracker")}
                {w.vehicle.driver_name ? ` · ${w.vehicle.driver_name}` : ""}
              </p>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}

/** Высота шторки по положению, в процентах области карты; кнопки стоят над ней. */
function detentBottom(d: Detent): number {
  if (d === "peek") return 24;
  if (d === "half") return 50;
  return 84;
}

function EmptyCard({ title, text, children }: { title: string; text?: string; children?: React.ReactNode }) {
  return (
    <div className="bg-card rounded-2xl p-4 text-center">
      <p className="text-sm font-medium">{title}</p>
      {text && <p className="mt-1 text-xs text-muted-foreground">{text}</p>}
      {children}
    </div>
  );
}

function PointRow({
  p,
  picked,
  onPick,
  time,
  t,
  tf,
  now,
  canOpenVehicle,
  canCommand,
  canUnblock,
  readOnly,
  canQuery,
}: {
  p: MapPoint;
  picked: boolean;
  onPick: (id: string) => void;
  time: (iso: string | null) => string;
  t: (k: string) => string;
  tf: (k: string, params: Record<string, string | number>) => string;
  now: number;
  canOpenVehicle: boolean;
  canCommand: boolean;
  canUnblock: boolean;
  readOnly: boolean;
  /** Не наблюдатель без сессии поддержки: лист может спрашивать провайдера. */
  canQuery: boolean;
}) {
  const stateText =
    p.state === "moving"
      ? `${t("kgStateMoving")}${p.speedKmh != null ? ` · ${tf("kgSpeed", { v: Math.round(p.speedKmh) })}` : ""}`
      : p.state === "parked"
        ? tf("kgStateParked", { time: time(p.at) })
        : p.at
          ? tf("kgStateStale", { time: time(p.at) })
          : t("kgStateNoFix");
  const stateColor = p.state === "moving" ? "text-success" : p.state === "parked" ? "text-blue-400" : "text-warning";
  const reason =
    p.unmatched === "fleet_dup" ? t("kgFleetDup") : p.unmatched === "provider_dup" ? t("kgProviderDup") : p.unmatched === "unknown" ? t("kgUnknownHint") : null;
  const relayUp = p.telemetry.relay === true;

  // Карточка — div, шапка — кнопка: лист с командами внутри кнопки был бы
  // кнопкой в кнопке (невалидно и ломает нажатия на телефоне).
  return (
    <div data-id={p.externalId} data-on={picked ? "1" : "0"} className={`bg-card rounded-2xl p-3 ${picked ? "!border-accent/70 !bg-accent/15" : ""}`}>
      <button type="button" onClick={() => onPick(p.externalId)} className="block w-full text-left">
        <div className="flex items-baseline gap-2">
          <span className="text-[15.5px] font-semibold">{p.plate}</span>
          {p.fleetNumber && <span className="rounded-md border border-foreground/15 px-1.5 font-mono text-[10.5px] text-muted-foreground">{p.fleetNumber}</span>}
          {/* Поднятое реле видно из списка: не надо раскрывать каждую, чтобы найти запертую. */}
          {relayUp && <AppIcon name="lock" className="size-3.5 shrink-0 self-center text-danger" />}
          {p.unmatched && (
            <span className="ml-auto rounded-md bg-foreground/10 px-1.5 text-[10.5px] text-muted-foreground">
              {t(p.unmatched === "archived" ? "kgArchived" : "kgNotInFleet")}
            </span>
          )}
        </div>
        <p className="mt-0.5 text-sm">
          <span className={`font-medium ${stateColor}`}>{stateText}</span>
          {!p.unmatched && <span className="text-muted-foreground"> · {p.driverName ?? t("noDriver")}</span>}
        </p>
        {/* И у «нет связи» тоже: трекер, умерший в поездке, иначе неделями
            показывал «нет связи с 14:37» без единого признака давности. */}
        {p.silentLong && <p className="mt-0.5 text-xs text-warning">{t("kgLongSilence")}</p>}
        {reason && <p className="mt-0.5 text-xs text-muted-foreground">{reason}</p>}
      </button>
      {picked && (
        <VehicleSheet
          p={p}
          now={now}
          time={time}
          canCommand={canCommand}
          canUnblock={canUnblock}
          readOnly={readOnly}
          canQuery={canQuery}
          canOpenVehicle={canOpenVehicle}
        />
      )}
    </div>
  );
}
