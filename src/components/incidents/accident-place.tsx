"use client";

// Место ДТП: улица руками, координаты — одним касанием. Поля, а не форма:
// тот же блок стоит и на первом экране «Новое ДТП», и отдельным шагом на
// карточке, и обе формы шлют одно и то же (`location_text`, `lat`, `lng`).
//
// ПРАВИЛО ЭКРАНА: текстовое поле видно ВСЕГДА — и до GPS, и после. Координаты
// в бланке страховой не говорят ничего, адрес говорит; «52.5200, 13.4050» в
// графе «Unfallort» европейского бланка выглядит как незаполненная графа.
//
// Отказ, таймаут и отсутствие сигнала между домами — ОДИН исход для человека:
// «впиши улицу руками». Различать их незачем: он стоит на обочине, и ему нужно
// место в записи, а не диагноз спутника.
import dynamic from "next/dynamic";
import { useRef, useState, useSyncExternalStore, useTransition } from "react";
import { accidentPlaceFromTracker, type TrackerPlace } from "@/lib/actions/accident-tracker";
import { streetAfterClear, streetAfterPoint } from "@/lib/incidents/tracker-place";
import { errorCode } from "@/lib/i18n/action-errors";
import { useI18n } from "@/lib/i18n/context";
import { formatDateTime } from "@/lib/i18n/datetime";
import { getMyPosition, usesNativeGeo } from "@/lib/maps/my-location";
import { Button } from "@/components/ui/button";
import { Input, Label } from "@/components/ui/input";

export interface AccidentPlaceValue {
  locationText: string;
  lat: number | null;
  lng: number | null;
}

/** Что происходит с GPS прямо сейчас. «denied» — любой неуспех, см. шапку. */
type GpsState = "idle" | "asking" | "done" | "denied";

const emptySubscribe = () => () => {};

/**
 * Можно ли вообще спрашивать место. Факт браузерный, и читается он через
 * `useSyncExternalStore`, а не setState в эффекте: на сервере снимок `null`
 * («ещё не знаем»), после гидратации — настоящий ответ. Так разметка сервера и
 * браузера не расходятся на целую кнопку.
 *
 * Защищённый контекст обязателен: по http браузер откажет ЕЩЁ ДО вопроса
 * человеку, и отказ был бы неотличим от «человек не разрешил».
 */
function readCanAsk(): boolean {
  return usesNativeGeo() || (window.isSecureContext && "geolocation" in navigator);
}

const canAskOnServer = () => null;

// Карта только в браузере и только когда есть точка: MapKit тяжёлый.
const PointMap = dynamic(() => import("@/components/ui/point-map").then((m) => m.PointMap), { ssr: false });

/**
 * Место из трекера KEPgeo (владелец 30.09): точка машины, ближайшая ко времени
 * ДТП. `enabled` — у человека есть право на KEPgeo и фирма его включила. Машина
 * и момент: на карточке ДТП — известны (`vehicleId`, `momentIso`); в форме
 * «Новое ДТП» — берутся из полей той же формы в момент нажатия.
 */
export interface TrackerSource {
  enabled: boolean;
  vehicleId?: string;
  momentIso?: string;
  timezone?: string | null;
}

/** Координаты в бланк и в ссылку: шесть знаков — это метры, больше не нужно. */
function coordText(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function AccidentPlace({
  initial,
  disabled = false,
  tracker,
}: {
  initial?: AccidentPlaceValue;
  disabled?: boolean;
  tracker?: TrackerSource;
}) {
  const { t, tf, tError, locale } = useI18n();
  const box = useRef<HTMLDivElement | null>(null);
  const [fromTracker, setFromTracker] = useState<TrackerPlace | null>(null);
  const [trackerNote, setTrackerNote] = useState<string | null>(null);
  const [trackerBusy, startTracker] = useTransition();
  const [locationText, setLocationText] = useState(initial?.locationText ?? "");
  // Улица, которую подставили МЫ по последней точке трекера (QA 30.09, F3):
  // пока поле равно ей, оно наше — новая точка её заменит, «Убрать координаты»
  // уберёт. Вписанное руками не трогаем никогда.
  const [autoStreet, setAutoStreet] = useState<string | null>(null);
  const [coords, setCoords] = useState<{ lat: number; lng: number } | null>(
    initial?.lat != null && initial?.lng != null ? { lat: initial.lat, lng: initial.lng } : null,
  );
  const [state, setState] = useState<GpsState>("idle");
  const canAsk = useSyncExternalStore<boolean | null>(
    emptySubscribe,
    readCanAsk,
    canAskOnServer,
  );

  const ask = () => {
    setState("asking");
    // Тот же путь, что у карты KEPgeo (`my-location.ts`): в приложении — через
    // плагин, и вопрос iOS один раз на всё приложение (спек 16.10, § 5.3).
    // Десять секунд — предел терпения на обочине; `maximumAge: 0`, потому что
    // вчерашняя точка из кэша укажет на депо, а не на место ДТП.
    void getMyPosition({ explicit: true, timeout: 10_000, maximumAge: 0 }).then((pos) => {
      if (!pos) {
        setState("denied");
        return;
      }
      setCoords({ lat: pos.lat, lng: pos.lon });
      setState("done");
      // Точка теперь с телефона: строка «по трекеру …» и улица той точки к ней
      // больше не относятся.
      setFromTracker(null);
      setLocationText((cur) => streetAfterClear(cur, autoStreet));
      setAutoStreet(null);
    });
  };

  const takeFromTracker = () => {
    const form = box.current?.closest("form");
    const vehicleId = tracker?.vehicleId ?? ((form?.elements.namedItem("vehicle_id") as HTMLSelectElement | null)?.value || "");
    const moment = tracker?.momentIso ? undefined : ((form?.elements.namedItem("occurred_at") as HTMLInputElement | null)?.value || "");
    if (!vehicleId || (!tracker?.momentIso && !moment)) {
      setTrackerNote(t("accTrackerNeedInput"));
      return;
    }
    setTrackerNote(null);
    startTracker(async () => {
      try {
        const r = await accidentPlaceFromTracker({ vehicleId, moment, momentIso: tracker?.momentIso });
        setCoords({ lat: r.lat, lng: r.lon });
        setState("idle");
        setFromTracker(r);
        // Улица — в пустое поле или вместо подставленной нами прежде; вписанное
        // руками не затираем.
        const next = streetAfterPoint(locationText, autoStreet, r.address);
        setLocationText(next);
        setAutoStreet(r.address && next === r.address ? r.address : null);
        if (!r.address) setTrackerNote(t("accTrackerNoAddress"));
      } catch (e) {
        setFromTracker(null);
        setTrackerNote(tError(errorCode(e)));
      }
    });
  };
  const delta = (n: number) => (n === 0 ? t("accTrackerExact") : n < 0 ? tf("accTrackerBefore", { n: -n }) : tf("accTrackerAfter", { n }));

  return (
    <div ref={box} className="space-y-2">
      <div>
        <Label htmlFor="location_text">{t("accPlaceLabel")}</Label>
        <Input
          id="location_text"
          name="location_text"
          value={locationText}
          disabled={disabled}
          autoComplete="off"
          onChange={(e) => setLocationText(e.target.value)}
        />
        <p className="mt-1 text-[11px] leading-snug text-muted-foreground">{t("accPlaceHint")}</p>
      </div>

      {/* Координаты уходят вместе с формой. Одна без другой — отказ на сервере
          (`coordPair`), поэтому и чистим их всегда парой. */}
      <input type="hidden" name="lat" value={coords ? String(coords.lat) : ""} />
      <input type="hidden" name="lng" value={coords ? String(coords.lng) : ""} />

      {!disabled && (canAsk === true || tracker?.enabled) && (
        <div className="flex flex-wrap gap-2">
          {tracker?.enabled && (
            <Button type="button" variant="secondary" loading={trackerBusy} onClick={takeFromTracker}>
              {t("accTrackerTake")}
            </Button>
          )}
          {canAsk === true && (
            <Button type="button" variant="secondary" disabled={state === "asking"} onClick={ask}>
              {t("accGpsTake")}
            </Button>
          )}
        </div>
      )}
      {trackerBusy && <p className="text-[11px] text-muted-foreground">{t("accTrackerAsking")}</p>}
      {trackerNote && <p className="text-[11px] leading-snug text-warning">{trackerNote}</p>}
      {/* Кнопки нет вовсе, а не «есть, но отключена»: отключённая кнопка обещает,
          что где-то её можно нажать, и человек ищет, где именно. */}
      {/* Подсказка стоит и рядом с кнопкой трекера (QA 30.09, F8a): трекер
          отказать может (нет точки в окне), и тогда путь один — улица руками. */}
      {canAsk === false && (
        <p className="text-[11px] leading-snug text-muted-foreground">{t("accGpsOff")}</p>
      )}

      {state === "asking" && <p className="text-[11px] text-muted-foreground">{t("accGpsAsking")}</p>}
      {state === "denied" && (
        <p className="text-[11px] leading-snug text-muted-foreground">{t("accGpsDenied")}</p>
      )}

      {coords && (
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[11px] text-muted-foreground">
            {state === "done" ? `${t("accGpsDone")}: ` : ""}
            {coordText(coords.lat, coords.lng)}
          </span>
          {/* OpenStreetMap, а не карты корпораций: ссылка уходит наружу вместе с
              местом ДТП, и лишнего адресата этим данным мы не заводим. */}
          <a
            href={`https://www.openstreetmap.org/?mlat=${coords.lat}&mlon=${coords.lng}#map=17/${coords.lat}/${coords.lng}`}
            target="_blank"
            rel="noreferrer noopener"
            className="text-[11px] underline"
          >
            {t("accGpsOnMap")}
          </a>
          {!disabled && (
            <button
              type="button"
              className="text-[11px] text-muted-foreground underline"
              onClick={() => {
                setCoords(null);
                setState("idle");
                setLocationText((cur) => streetAfterClear(cur, autoStreet));
                setAutoStreet(null);
                setFromTracker(null);
                setTrackerNote(null);
              }}
            >
              {t("accGpsClear")}
            </button>
          )}
        </div>
      )}
      {/* Откуда место — словами, и карта: «это та локация?» (владелец 30.09). */}
      {coords && fromTracker && (
        <p className="text-[11px] leading-snug text-foreground">
          {tf("accTrackerFrom", { plate: fromTracker.plate, time: formatDateTime(fromTracker.at, tracker?.timezone ?? null, locale), delta: delta(fromTracker.deltaMin) })}
        </p>
      )}
      {/* ДТП старше суток: истории перестановок трекеров нет, точка — с трекера,
          который стоит на машине сейчас (QA 30.09, F8c). Честно, а не молча. */}
      {coords && fromTracker?.trackerMayHaveMoved && (
        <p className="text-[11px] leading-snug text-warning">{t("accTrackerMaybeMoved")}</p>
      )}
      {coords && <PointMap lat={coords.lat} lon={coords.lng} label={t("accGpsOnMap")} />}
    </div>
  );
}
