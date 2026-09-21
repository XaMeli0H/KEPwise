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
import { useState, useSyncExternalStore } from "react";
import { useI18n } from "@/lib/i18n/context";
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
  return window.isSecureContext && "geolocation" in navigator;
}

const canAskOnServer = () => null;

/** Координаты в бланк и в ссылку: шесть знаков — это метры, больше не нужно. */
function coordText(lat: number, lng: number): string {
  return `${lat.toFixed(6)}, ${lng.toFixed(6)}`;
}

export function AccidentPlace({
  initial,
  disabled = false,
}: {
  initial?: AccidentPlaceValue;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const [locationText, setLocationText] = useState(initial?.locationText ?? "");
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
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setCoords({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setState("done");
      },
      () => setState("denied"),
      // Десять секунд — предел терпения на обочине; `maximumAge: 0`, потому что
      // вчерашняя точка из кэша браузера укажет на депо, а не на место ДТП.
      { enableHighAccuracy: true, timeout: 10_000, maximumAge: 0 },
    );
  };

  return (
    <div className="space-y-2">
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

      {canAsk === true && !disabled && (
        <Button type="button" variant="secondary" disabled={state === "asking"} onClick={ask}>
          {t("accGpsTake")}
        </Button>
      )}
      {/* Кнопки нет вовсе, а не «есть, но отключена»: отключённая кнопка обещает,
          что где-то её можно нажать, и человек ищет, где именно. */}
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
              }}
            >
              {t("accGpsClear")}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
