"use client";

// Лента событий KEPgeo (этап 4): чипы «24 ч / 7 дней», фильтр по машине,
// список по дням с иконками. События приходят server action'ом при каждом
// изменении периода или машины; первая загрузка — сразу при открытии.
//
// Что держим: пустое состояние без обвинений («спокойный день выглядит так»),
// зажим провайдера по назначению трекера — словами с датой, предел в 200 строк
// — подсказкой сузить период; незнакомый тип события показывается сырым.
import { useEffect, useState, useTransition } from "react";
import { listEvents, type EventsResult } from "@/lib/actions/kepgeo-events";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDate, formatTime } from "@/lib/i18n/datetime";
import type { Locale } from "@/lib/i18n/locales";
import { dayKeyIn, eventDetail, eventIcon, eventLabelKey, groupByDay, type EventsRange } from "@/lib/telematics/kepgeo-events";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { KepgeoTabs } from "./kepgeo-tabs";

export function EventsScreen({
  locale,
  timezone,
  vehicles,
  initialVehicle,
  initialRange,
  canRead = true,
}: {
  locale: Locale;
  timezone: string | null;
  vehicles: { id: string; plate: string }[];
  initialVehicle: string | null;
  initialRange: EventsRange;
  /** Можно спрашивать провайдера от имени фирмы: не наблюдатель без сессии поддержки (R1). */
  canRead?: boolean;
}) {
  const { t, tf, tError } = useI18n();
  const [range, setRange] = useState<EventsRange>(initialRange);
  const [vehicle, setVehicle] = useState<string | null>(initialVehicle);
  const [data, setData] = useState<EventsResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, startLoad] = useTransition();

  // Загрузка при открытии и при каждой смене периода или машины. Адрес
  // страницы держит выбор (?range=&vehicle=), чтобы ссылка из листа машины и
  // «назад» открывали то же самое.
  useEffect(() => {
    // Наблюдатель без поддержки: ни одного запроса от имени фирмы — строка ниже объясняет.
    if (!canRead) return;
    startLoad(async () => {
      setError(null);
      try {
        // Границы чипа считает сервер в поясе фирмы — те же, что у истории.
        setData(await listEvents({ range, vehicle: vehicle ?? undefined }));
      } catch (e) {
        setData(null);
        setError(tError(errorCode(e)));
      }
    });
    const qs = new URLSearchParams();
    if (range !== "24h") qs.set("range", range);
    if (vehicle) qs.set("vehicle", vehicle);
    const q = qs.toString();
    // Родной replaceState (Next его понимает) — без повторного рендера страницы с сервера.
    window.history.replaceState(null, "", q ? `/kepgeo/events?${q}` : "/kepgeo/events");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range, vehicle, canRead]);

  const days = data ? groupByDay(data.events, timezone) : [];
  const todayKey = dayKeyIn(new Date().toISOString(), timezone);
  const chip = (active: boolean) =>
    `shrink-0 rounded-full border px-3 py-1.5 text-[13px] ${active ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"}`;
  // Зажим по машине: в ответе `{veh_N: iso}` — берём самый поздний, если фильтр не по одной машине.
  const clampedAt = data?.clamped
    ? Object.entries(data.clamped)
        .filter(([id]) => !vehicle || id === vehicle)
        .map(([, iso]) => iso)
        .sort()
        .pop() ?? null
    : null;

  return (
    <div className="space-y-4">
      {/* Шапка и вкладки — как у зон и отчётов: разделы KEPgeo переключаются одинаково. */}
      <h1 className="text-xl font-semibold">
        <AppIcon name="bell" className="inline size-5 -translate-y-px" /> KEPgeo · {t("kgEventsTitle")}
      </h1>
      <KepgeoTabs current="events" />
      <p className="text-sm text-muted-foreground">{t("kgEventsIntro")}</p>

      <div className="flex flex-wrap items-center gap-2">
        {(["24h", "7d"] as const).map((r) => (
          <button key={r} type="button" aria-pressed={range === r} className={chip(range === r)} onClick={() => setRange(r)}>
            {t(r === "24h" ? "kgRange24h" : "kgRange7d")}
          </button>
        ))}
        <select
          aria-label={t("vehicle")}
          value={vehicle ?? ""}
          onChange={(e) => setVehicle(e.target.value || null)}
          className="ml-auto max-w-[55%] rounded-full border border-foreground/15 bg-card px-3 py-1.5 text-[13px] text-foreground"
        >
          <option value="">{t("kgEventsAllVehicles")}</option>
          {vehicles.map((v) => (
            <option key={v.id} value={v.id}>
              {v.plate}
            </option>
          ))}
        </select>
      </div>

      {!canRead && <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">{t("kgObserverSupportOnly")}</p>}
      {error && <p className="rounded-xl border border-danger/40 bg-danger/10 px-3 py-2 text-xs text-foreground">{error}</p>}
      {data?.clipped && <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">{t("kgEventsClipped")}</p>}
      {clampedAt && (
        <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">
          {tf("kgClampedFrom", { date: formatDate(clampedAt, timezone, locale) })}
        </p>
      )}
      {data?.truncated && <p className="rounded-xl border border-warning/40 bg-warning/10 px-3 py-2 text-xs text-foreground">{t("kgEventsTruncated")}</p>}

      {loading && !data ? (
        <p className="py-8 text-center text-sm text-muted-foreground">{t("kgHistLoading")}</p>
      ) : data && data.events.length === 0 ? (
        <div className="bg-card rounded-2xl p-5 text-center">
          <p className="text-sm font-medium">{t("kgEventsEmpty")}</p>
          <p className="mt-1 text-xs text-muted-foreground">{t("kgEventsEmptyHint")}</p>
        </div>
      ) : (
        <div className={`space-y-4 ${loading ? "opacity-60" : ""}`} aria-busy={loading}>
          {days.map((d) => (
            <section key={d.day} className="space-y-1.5">
              <h2 className="px-1 font-mono text-[10.5px] uppercase tracking-[0.08em] text-muted-foreground">
                {d.day === todayKey ? t("today") : formatDate(d.events[0].eventTime, timezone, locale)}
              </h2>
              <ul className="bg-card divide-y divide-foreground/10 rounded-2xl">
                {d.events.map((e) => {
                  const key = eventLabelKey(e.type);
                  const detail = eventDetail(e);
                  const plate = data?.plates[e.vehicleId] ?? e.vehicleId;
                  const tone = e.type === "alarm" || e.type === "deviceOverspeed" ? "text-danger" : e.type === "deviceOffline" ? "text-warning" : "text-muted-foreground";
                  return (
                    <li key={e.id} className="flex items-start gap-3 px-3 py-2.5">
                      <AppIcon name={eventIcon(e.type) as AppIconName} className={`mt-0.5 size-4 shrink-0 ${tone}`} />
                      <div className="min-w-0 flex-1">
                        <p className="text-[13.5px]">
                          <span className="font-semibold">{plate}</span>
                          <span className="text-foreground"> · {key ? t(key) : <span className="font-mono text-xs">{e.type}</span>}</span>
                        </p>
                        {detail && <p className="truncate text-xs text-muted-foreground">{detail}</p>}
                      </div>
                      <time className="shrink-0 tabular-nums text-xs text-muted-foreground" dateTime={e.eventTime}>
                        {formatTime(e.eventTime, timezone, locale)}
                      </time>
                    </li>
                  );
                })}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
