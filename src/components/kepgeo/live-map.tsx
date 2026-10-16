"use client";

// Карта KEPgeo с маркерами машин. Только клиент: MapKit трогает window.
// Подложка — Apple Maps (MapKit JS, с 14.10; до того — MapLibre со своим стилем
// «kepwise-dark»). С 16.10 «как у почты»: приглушённая (Muted Standard) в обеих
// темах и без чужих точек интереса, камера входа — на мне (`@/lib/maps/kepgeo-map`).
// Загрузка, токен и повторы при сбое — в `@/lib/maps/mapkit-client`; логотип и
// «Rechtliches» Apple рисует сам, и по условиям Apple они должны быть видны.
//
// С 27.09 это ЕДИНСТВЕННАЯ карта раздела: зоны (круги, выбор центра) и трек
// истории рисуются оверлеями поверх неё, пока открыта их вкладка шторки, —
// карта не пересоздаётся при переключении разделов. Шторка закрывает низ
// карты, но не меняет её размер: полёты и «уместить всех» учитывают высоту
// шторки отступом (`bottomInset`), который меняется только после отпускания
// шторки, не на каждом кадре. Масштабы («не дальше 15») — в единицах MapLibre,
// перевод в регионы Apple — `@/lib/maps/camera`.
import { useEffect, useRef, useState, type RefObject } from "react";
import { markerSignature, pointLook, type MapPoint, type PointLook } from "@/lib/telematics/map";
import type { KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { trackBounds, trackCameraMove, type TrackPoint } from "@/lib/telematics/kepgeo-history";
import { boundsOf, NO_PAD, regionAt, regionContains, regionFit, sheetInset, zoomOf, type Bounds, type Pad, type Region } from "@/lib/maps/camera";
import {
  centeredAnnotation,
  fromMapkitRegion,
  toMapkitRegion,
  useDarkTheme,
  useGeoGranted,
  useMapkit,
} from "@/lib/maps/mapkit-client";
import { applyKepgeoTheme, entryCamera, kepgeoMapOptions, regionAroundMe } from "@/lib/maps/kepgeo-map";
import { readLastRegion, writeLastRegion } from "@/lib/maps/last-region";
import { geoPermission, type MyPosition } from "@/lib/maps/my-location";
import { MapUnavailable } from "@/components/ui/map-unavailable";

/** Регион пишем не чаще: пальцем карту двигают десятками событий подряд. */
const REGION_SAVE_MS = 1_000;
/** Ответ «геоданные запрещены» позже этого после входа камеру уже не трогает. */
const ENTRY_WINDOW_MS = 2_000;

/**
 * Запретил ли человек геоданные: в приложении с плагином — разрешение iOS у
 * плагина (один раз на вход), иначе — Permissions API сайта. Нет API или
 * ответа — false: тогда заглушка «последний регион» ждёт позицию, как раньше.
 */
function useGeoDenied(nativeGeo: boolean): boolean {
  const [denied, setDenied] = useState(false);
  useEffect(() => {
    let status: PermissionStatus | null = null;
    let alive = true;
    if (nativeGeo) {
      void geoPermission().then((p) => alive && setDenied(p === "denied"));
      return () => {
        alive = false;
      };
    }
    const sync = () => alive && status && setDenied(status.state === "denied");
    navigator.permissions
      ?.query({ name: "geolocation" })
      .then((s) => {
        status = s;
        sync();
        s.addEventListener("change", sync);
      })
      .catch(() => {});
    return () => {
      alive = false;
      status?.removeEventListener("change", sync);
    };
  }, [nativeGeo]);
  return denied;
}

/**
 * Своя метка «я» в приложении — синяя точка как у Apple. MapKit JS рисует свою
 * (`showsUserLocation`) через `navigator.geolocation` WKWebView, а это второй
 * вопрос iOS на каждый запуск, — поэтому в приложении точку ставим сами по
 * позиции плагина. Стили — здесь, а не в globals.css: метка одна и только тут.
 */
function meElement(label: string): HTMLElement {
  const el = document.createElement("i");
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", label);
  el.dataset.kwMe = "1";
  Object.assign(el.style, {
    display: "block",
    width: "18px",
    height: "18px",
    borderRadius: "999px",
    background: "#0a84ff",
    border: "3px solid #fff",
    boxShadow: "0 1px 4px rgba(0,0,0,.35)",
    pointerEvents: "none",
  } satisfies Partial<CSSStyleDeclaration>);
  return el;
}

/** Круг точности вокруг меня — только пока он осмысленный (до 2 км). */
const ME_ACCURACY_MAX_M = 2_000;

// «Нет свежих данных» — серый, не жёлтый (решение владельца 28.09): молчащий
// трекер — не тревога.
const COLOR: Record<PointLook, string> = {
  moving: "#10b981",
  parked: "#2563eb",
  quiet: "#7b8494",
};

const M_PER_DEG = 111_320;

export interface ZoneDraft {
  lat: number;
  lon: number;
  radiusM: number;
}

/** Слой зон — пока открыта вкладка «Зоны». */
export interface ZonesOverlay {
  zones: KepgeoZone[];
  /** Круг, который сейчас правят/создают; `lat/lon` NaN — центра ещё нет. */
  draft: ZoneDraft | null;
  /** Нажатие на карту задаёт центр черновика. */
  pick: boolean;
}

/** Трек истории машины — пока открыта её история. */
export interface TrackOverlay {
  /** null — трек выключен или ещё не пришёл. */
  points: TrackPoint[] | null;
  /** Где машина сейчас — показываем, пока трека нет. */
  center: { lat: number; lon: number } | null;
  labels: { start: string; end: string; now: string };
}

/** Куда подлететь: меняется `at` — летим. `zoom` — не меньше этого. */
export interface MapFocus {
  lat: number;
  lon: number;
  at: number;
  zoom?: number;
}

/**
 * Фото водителей, которые уже показывались: путь → ссылка, с которой картинка загрузилась.
 * Метка едущей машины пересоздаётся при смене курса, а подписанная ссылка того же фото от
 * запроса к запросу другая — без этой памяти лицо мигало бы на каждом повороте.
 */
const loadedPhotos = new globalThis.Map<string, string>();

/**
 * Номер на метке превращается в фото 40 px с номером-плашкой снизу; стрелка курса остаётся.
 * Ссылка подписана на час: если она успела протухнуть, метка возвращается к номеру и
 * пробует свежую ссылку из последних данных.
 */
function showPhoto(el: HTMLElement, path: string, url: string, freshUrl: string, label: string) {
  const text = [...el.childNodes].find((n) => n.nodeType === Node.TEXT_NODE);
  text?.remove();
  el.classList.add("kg-marker-photo");
  const img = document.createElement("img");
  img.alt = "";
  img.draggable = false;
  const badge = document.createElement("b");
  badge.textContent = label;
  img.onerror = () => {
    img.remove();
    badge.remove();
    el.classList.remove("kg-marker-photo");
    el.prepend(label);
    if (loadedPhotos.get(path) === url) loadedPhotos.delete(path);
    if (url !== freshUrl) attachPhoto(el, path, freshUrl, label);
  };
  img.src = url;
  el.prepend(img);
  el.appendChild(badge);
}

/**
 * Фото закреплённого водителя вместо номера (254). Пока картинка не загрузилась и когда
 * загрузиться не смогла — метка прежняя, с номером: пустого кружка на карте не бывает.
 */
function attachPhoto(el: HTMLElement, path: string, freshUrl: string, label: string) {
  const known = loadedPhotos.get(path);
  if (known) {
    showPhoto(el, path, known, freshUrl, label);
    return;
  }
  const probe = new Image();
  probe.onload = () => {
    loadedPhotos.set(path, freshUrl);
    showPhoto(el, path, freshUrl, freshUrl, label);
  };
  probe.src = freshUrl;
}

function markerElement(p: MapPoint, picked: boolean): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  const look = pointLook(p);
  const color = p.unmatched ? "#9aa7bd" : COLOR[look];
  el.className = "kg-marker";
  el.dataset.state = p.unmatched ? "unknown" : look;
  if (picked) el.dataset.on = "1";
  el.style.setProperty("--kg", color);
  // Подпись — номер парка, у чужой точки — госномер провайдера.
  const label = p.fleetNumber ?? p.plate;
  el.textContent = label;
  el.setAttribute("aria-label", p.plate);
  // Едущая машина смотрит по курсу; у стоящей курс — с последней поездки,
  // поэтому стрелка только у едущих.
  if (p.state === "moving" && p.courseDeg !== null && !p.unmatched) {
    const arrow = document.createElement("i");
    arrow.className = "kg-marker-arrow";
    arrow.style.transform = `rotate(${p.courseDeg}deg)`;
    el.appendChild(arrow);
  }
  if (!p.unmatched && p.driverPhotoPath && p.driverPhotoUrl) attachPhoto(el, p.driverPhotoPath, p.driverPhotoUrl, label);
  return el;
}

/** Точка старта/финиша трека или «сейчас» — маленький круг цветом смысла. */
function dot(color: string, label: string): HTMLElement {
  const el = document.createElement("i");
  el.className = "kg-hist-dot";
  el.style.setProperty("--kg", color);
  el.setAttribute("aria-label", label);
  el.setAttribute("role", "img");
  return el;
}

function circleStyle(fill: string, fillOpacity: number, stroke: string, dashed = false): mapkit.Style {
  return new mapkit.Style({ fillColor: fill, fillOpacity, strokeColor: stroke, lineWidth: 2, ...(dashed ? { lineDash: [6, 4] } : {}) });
}

function circle(lat: number, lon: number, radiusM: number, style: mapkit.Style): mapkit.CircleOverlay {
  return new mapkit.CircleOverlay(new mapkit.Coordinate(lat, lon), radiusM, { style, enabled: false });
}

/** Прямоугольник, в котором лежат все круги зон. */
function zonesBounds(zones: readonly KepgeoZone[]): Bounds | null {
  const pts = zones.flatMap((z) => {
    const dLat = z.radiusM / M_PER_DEG;
    const dLon = z.radiusM / (M_PER_DEG * Math.cos((z.lat * Math.PI) / 180));
    return [
      { lat: z.lat - dLat, lon: z.lon - dLon },
      { lat: z.lat + dLat, lon: z.lon + dLon },
    ];
  });
  return boundsOf(pts);
}

export function LiveMap({
  points,
  picked,
  onPick,
  locateAt,
  bottomInset,
  zones,
  track,
  focus,
  onMapClick,
  sheetRef,
  owner,
  fitAllAt,
  fleet,
  nativeGeo = false,
  me = null,
  meLabel = "",
}: {
  points: MapPoint[];
  picked: string | null;
  onPick: (externalId: string) => void;
  /**
   * Своя позиция («Где я», позже — сама при входе): меняется — карта встаёт на
   * мне районом ~5 км, и весь парк поверх уже не вписывается (В1, 16.10).
   */
  locateAt: { lat: number; lon: number; at: number } | null;
  /** Высота шторки в px — закрытая ею часть карты (обновляется после отпускания). */
  bottomInset: number;
  zones: ZonesOverlay | null;
  track: TrackOverlay | null;
  focus: MapFocus | null;
  /** Нажатие на пустую карту (выбор центра зоны). */
  onMapClick?: (lat: number, lon: number) => void;
  /** Шторка: логотип Apple едет за её верхним краем каждый кадр, не после отпускания. */
  sheetRef?: RefObject<HTMLElement | null>;
  /** Чья карта: ключ последнего региона (заглушка камеры до своей позиции). */
  owner: { userId: string; orgId: string };
  /** «Весь автопарк»: меняется — вписать весь парк. */
  fitAllAt: number | null;
  /** Весь парк без фильтров шторки — для «Весь автопарк» и камеры входа. */
  fleet: MapPoint[];
  /** Позиция — от плагина приложения: своя метка «я» вместо точки MapKit. */
  nativeGeo?: boolean;
  /** Своя позиция для метки «я» (только при `nativeGeo`); только в памяти. */
  me?: MyPosition | null;
  /** Подпись метки «я» для экранного диктора. */
  meLabel?: string;
}) {
  const kit = useMapkit();
  const dark = useDarkTheme();
  const geoGranted = useGeoGranted();
  const geoDenied = useGeoDenied(nativeGeo);
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<mapkit.Map | null>(null);
  const markers = useRef<globalThis.Map<string, { ann: mapkit.Annotation; sig: string }>>(new globalThis.Map());
  const fitted = useRef(false);
  const entryDone = useRef(false);
  const zonesFitted = useRef(false);
  const zoneOverlays = useRef<mapkit.Overlay[]>([]);
  const draftOverlay = useRef<mapkit.Overlay | null>(null);
  const draftPin = useRef<mapkit.Annotation | null>(null);
  const trackOverlays = useRef<mapkit.Overlay[]>([]);
  const trackDots = useRef<mapkit.Annotation[]>([]);
  const meDot = useRef<{ ann: mapkit.Annotation; ring: mapkit.CircleOverlay | null } | null>(null);
  // Оверлеи и метки ставим, когда карта создана.
  const [ready, setReady] = useState(false);
  // Обработчики и тема — в ref: слушатели карты вешаются один раз.
  const clickRef = useRef(onMapClick);
  const pickRef = useRef(false);
  const onPickRef = useRef(onPick);
  const darkRef = useRef(dark);
  // Камере входа и «Весь автопарк» нужны свежие данные — без пересоздания карты по ним.
  const fleetRef = useRef(fleet);
  const geoDeniedRef = useRef(geoDenied);
  // Чем закончилась камера входа и когда — для позднего ответа «запрещено».
  const entryKind = useRef<{ kind: string; at: number } | null>(null);
  const locateRef = useRef(locateAt);
  const ownerRef = useRef(owner);
  const { userId, orgId } = owner;
  useEffect(() => {
    onPickRef.current = onPick;
    clickRef.current = onMapClick;
    pickRef.current = Boolean(zones?.pick);
    darkRef.current = dark;
    fleetRef.current = fleet;
    geoDeniedRef.current = geoDenied;
    locateRef.current = locateAt;
    ownerRef.current = owner;
  });

  /**
   * Видимая часть карты (над шторкой) и отступы «уместить» (сверху — под
   * пилюлю свежести). Шторку MapKit уже вычел сам: `map.padding` (эффект
   * ниже) — регионы вписываются в часть над ней.
   */
  const frame = (m: mapkit.Map, fit: boolean, side = 40): { box: { w: number; h: number }; pad: Pad } => {
    const el = m.element as HTMLElement;
    const b = { w: el.clientWidth, h: Math.max(1, el.clientHeight - m.padding.bottom) };
    return { box: b, pad: fit ? { top: 90, right: side, bottom: 24, left: side } : NO_PAD };
  };

  const flyTo = (m: mapkit.Map, c: { lat: number; lon: number }, zoom: number) => {
    const { box: b, pad } = frame(m, false);
    m.setRegionAnimated(toMapkitRegion(regionAt(c, zoom, b, pad)), true);
  };

  const fitBounds = (m: mapkit.Map, bounds: Bounds, maxZoom: number, animate: boolean, side = 40) => {
    const { box: b, pad } = frame(m, true, side);
    m.setRegionAnimated(toMapkitRegion(regionFit(bounds, b, pad, maxZoom)), animate);
  };

  const currentZoom = (m: mapkit.Map) => zoomOf(fromMapkitRegion(m.region), frame(m, false).box);

  const kitReady = kit.status === "ready";
  useEffect(() => {
    if (!kitReady || !box.current || map.current) return;
    const el = box.current;
    // Первый кадр — сразу туда, куда смотрит камера входа (без Берлина); точная
    // постановка под шторку — эффектом ниже, когда у карты уже есть `padding`.
    const entry = entryCamera({
      me: locateRef.current,
      lastRegion: readLastRegion(ownerRef.current.userId, ownerRef.current.orgId),
      fleet: boundsOf(fleetRef.current),
      geoDenied: geoDeniedRef.current,
    });
    const m = new mapkit.Map(el, {
      ...kepgeoMapOptions(darkRef.current),
      ...(entry.region ? { region: toMapkitRegion(entry.region) } : {}),
    });
    m.addEventListener("single-tap", (e) => {
      if (!pickRef.current) return;
      // В типах пакета у события нет pointOnPage, хотя MapKit его передаёт.
      const c = m.convertPointOnPageToCoordinate((e as unknown as { pointOnPage: DOMPoint }).pointOnPage);
      clickRef.current?.(c.latitude, c.longitude);
    });
    map.current = m;
    setReady(true);
    const known = markers.current;
    return () => {
      m.destroy();
      map.current = null;
      known.clear();
      zoneOverlays.current = [];
      draftOverlay.current = null;
      draftPin.current = null;
      trackOverlays.current = [];
      trackDots.current = [];
      meDot.current = null;
      fitted.current = false;
      zonesFitted.current = false;
      entryDone.current = false;
      entryKind.current = null;
      el.removeAttribute("data-kw-map-ready");
      setReady(false);
    };
  }, [kitReady]);

  // Шторка → `padding` карты: регионы вписываются в часть над ней (логотип
  // за шторкой ведёт эффект ниже, каждый кадр). Сам
  // `padding` сдвинул бы картинку (MapKit держит регион в новой видимой
  // части) — поэтому верх карты оставляем на месте: та же точка в той же
  // строке экрана, тот же масштаб.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const el = m.element as HTMLElement;
    const h = el.clientHeight;
    const next = sheetInset(h, bottomInset);
    const prev = m.padding.bottom;
    if (next === prev) return;
    const rect = el.getBoundingClientRect();
    const center = m.convertPointOnPageToCoordinate(new DOMPoint(rect.left + rect.width / 2, rect.top + (h - next) / 2));
    const span = m.region.span;
    m.padding = new mapkit.Padding(0, 0, next, 0);
    const scale = Math.max(1, h - next) / Math.max(1, h - prev);
    m.setRegionAnimated(new mapkit.CoordinateRegion(center, new mapkit.CoordinateSpan(span.latitudeDelta * scale, span.longitudeDelta)), false);
  }, [ready, bottomInset]);

  // Камера входа — один раз на карту, после `padding` (эффект выше): своя
  // позиция → район вокруг меня, иначе последний регион. Весь парк (нет ни того,
  // ни другого или геоданные запрещены) вписывает эффект меток, как раньше, —
  // когда придут точки.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || entryDone.current) return;
    entryDone.current = true;
    const own = ownerRef.current;
    const entry = entryCamera({
      me: locateRef.current,
      lastRegion: readLastRegion(own.userId, own.orgId),
      fleet: null,
      geoDenied: geoDeniedRef.current,
    });
    entryKind.current = { kind: entry.kind, at: Date.now() };
    if (entry.kind === "none") return;
    fitted.current = true;
    m.setRegionAnimated(toMapkitRegion(entry.region), false);
  }, [ready]);

  // Ответ Permissions API пришёл уже после входа и он «запрещено»: позиции не
  // будет — заглушка «последний регион» уступает весь парк (§ 5.2). Только в
  // первые секунды: потом человек уже сам водит карту.
  useEffect(() => {
    const m = map.current;
    const e = entryKind.current;
    if (!m || !ready || !geoDenied || e?.kind !== "last" || Date.now() - e.at > ENTRY_WINDOW_MS) return;
    entryKind.current = { kind: "fleet", at: e.at };
    const b = boundsOf(fleetRef.current);
    if (b) fitBounds(m, b, 14, false);
    else fitted.current = false;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, geoDenied]);

  // Где смотрит карта — заглушка камеры для следующего входа (24 ч, только на
  // этом устройстве). Пишем по окончании движения и не чаще раза в секунду.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    // Регион снимаем сразу (на уходе карта может быть уже разрушена), пишем следом.
    let pending: Region | null = null;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const save = () => {
      timer = null;
      if (pending) writeLastRegion(userId, orgId, pending);
      pending = null;
    };
    const onEnd = () => {
      pending = fromMapkitRegion(m.region);
      timer ??= setTimeout(save, REGION_SAVE_MS);
    };
    m.addEventListener("region-change-end", onEnd);
    return () => {
      m.removeEventListener("region-change-end", onEnd);
      if (timer) clearTimeout(timer);
      save();
    };
  }, [ready, userId, orgId]);

  // «Где мы» — синяя точка Apple, только когда человек разрешил геоданные
  // (или «Где я» уже нашёл его — браузер без Permissions API). Карту за точкой
  // не таскаем: подлёт — по «Где я». В приложении с плагином точку MapKit не
  // включаем вовсе — её рисует эффект ниже по позиции плагина.
  const showMe = !nativeGeo && (geoGranted || locateAt !== null);
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.showsUserLocation = showMe;
    m.tracksUserLocation = false;
  }, [ready, showMe]);

  // Своя метка «я» в приложении: двигаем, а не пересоздаём; круг точности — заново.
  const meLat = nativeGeo ? me?.lat : undefined;
  const meLon = nativeGeo ? me?.lon : undefined;
  const meAcc = nativeGeo ? me?.accuracy : undefined;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const cur = meDot.current;
    if (cur?.ring) m.removeOverlay(cur.ring);
    if (meLat === undefined || meLon === undefined) {
      if (cur) m.removeAnnotation(cur.ann);
      meDot.current = null;
      return;
    }
    const ring =
      meAcc && meAcc > 0 && meAcc <= ME_ACCURACY_MAX_M
        ? circle(meLat, meLon, meAcc, new mapkit.Style({ fillColor: "#0a84ff", fillOpacity: 0.12, strokeColor: "#0a84ff", strokeOpacity: 0.3, lineWidth: 1 }))
        : null;
    if (ring) m.addOverlay(ring);
    if (cur) {
      cur.ann.coordinate = new mapkit.Coordinate(meLat, meLon);
      meDot.current = { ann: cur.ann, ring };
    } else {
      const ann = centeredAnnotation(meLat, meLon, meElement(meLabel));
      m.addAnnotation(ann);
      meDot.current = { ann, ring };
    }
    // Подпись меняется только со сменой языка — метку ради неё не пересоздаём.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, meLat, meLon, meAcc]);

  // Логотип Apple и «Rechtliches» — над шторкой и во время её движения: шторка
  // едет `transform`/`height` в своём style (use-sheet-drag), здесь — та же
  // правка стиля, раз в кадр, в CSS-переменную `--kg-sheet` (её читает
  // правило `.kg-map .mk-controls-container` в globals.css). `padding` карты
  // меняется только после отпускания — им логотип отставал бы (владелец 14.10).
  useEffect(() => {
    const sheetEl = sheetRef?.current;
    const el = box.current;
    if (!sheetEl || !el || !ready) return;
    let frame = 0;
    const sync = () => {
      frame = 0;
      const covered = el.getBoundingClientRect().bottom - sheetEl.getBoundingClientRect().top;
      el.style.setProperty("--kg-sheet", `${Math.max(0, Math.round(covered))}px`);
    };
    const schedule = () => {
      if (!frame) frame = requestAnimationFrame(sync);
    };
    sync();
    const mo = new MutationObserver(schedule);
    mo.observe(sheetEl, { attributes: true, attributeFilter: ["style"] });
    window.addEventListener("resize", schedule);
    return () => {
      mo.disconnect();
      window.removeEventListener("resize", schedule);
      if (frame) cancelAnimationFrame(frame);
    };
  }, [ready, sheetRef]);

  // Тема KEPwise сменилась — подложка следом, без пересоздания карты.
  useEffect(() => {
    if (map.current) applyKepgeoTheme(map.current, dark);
  }, [dark, ready]);

  // Маркеры: пересоздаём только изменившиеся (подпись вида), остальные двигаем.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const seen = new Set<string>();
    for (const p of points) {
      seen.add(p.externalId);
      const sig = markerSignature(p, picked === p.externalId);
      const prev = markers.current.get(p.externalId);
      if (prev && prev.sig === sig) {
        prev.ann.coordinate = new mapkit.Coordinate(p.lat, p.lon);
        continue;
      }
      const el = markerElement(p, picked === p.externalId);
      const id = p.externalId;
      el.addEventListener("click", (ev) => {
        // В режиме «укажи центр зоны» маркер не перехватывает нажатие.
        if (pickRef.current) return;
        ev.stopPropagation();
        onPickRef.current(id);
      });
      if (pickRef.current) el.style.pointerEvents = "none";
      if (prev) m.removeAnnotation(prev.ann);
      const ann = centeredAnnotation(p.lat, p.lon, el);
      m.addAnnotation(ann);
      markers.current.set(id, { ann, sig });
    }
    for (const [id, { ann }] of markers.current) {
      if (!seen.has(id)) {
        m.removeAnnotation(ann);
        markers.current.delete(id);
      }
    }
    // Первый раз — показать весь парк, если камера входа не встала на мне или
    // на последнем регионе; дальше карту не дёргаем: человек мог её сдвинуть,
    // и прыжок на каждое обновление раздражает.
    if (!fitted.current && points.length > 0) {
      fitted.current = true;
      // Шторка закрывает низ карты: парк должен уместиться над ней.
      fitBounds(m, boundsOf(points)!, 14, false);
    }
    // Метки первой порции стоят — пометка для замера скорости (Task 9).
    box.current?.setAttribute("data-kw-map-ready", "1");
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, points, picked]);

  // В режиме выбора центра маркеры «прозрачны» для нажатий, курсор — прицел.
  const pickMode = Boolean(zones?.pick);
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.element as HTMLElement).style.cursor = pickMode ? "crosshair" : "";
    for (const { ann } of markers.current.values()) {
      const el = ann.element.firstElementChild as HTMLElement | null;
      if (el) el.style.pointerEvents = pickMode ? "none" : "";
    }
  }, [ready, pickMode, points]);

  // Выбранная машина — наехать (центр — в видимую над шторкой часть).
  useEffect(() => {
    const m = map.current;
    if (!m || !picked) return;
    const p = points.find((x) => x.externalId === picked);
    if (!p) return;
    flyTo(m, p, Math.max(currentZoom(m), 15));
    // Только при смене выбора: новая порция точек не должна снова тащить карту.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  // Своя позиция пришла — встать на мне (район ~5 км); весь парк после этого
  // сам уже не вписывается. До готовности карты позицию подхватит камера входа.
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || !locateAt) return;
    fitted.current = true;
    m.setRegionAnimated(toMapkitRegion(regionAroundMe(locateAt)), true);
  }, [locateAt, ready]);

  // «Весь автопарк» — вписать весь парк, без фильтров шторки (машин нет — ничего).
  useEffect(() => {
    const m = map.current;
    if (!m || !ready || fitAllAt === null) return;
    const b = boundsOf(fleetRef.current);
    if (b) fitBounds(m, b, 14, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitAllAt]);

  useEffect(() => {
    const m = map.current;
    if (!m || !focus) return;
    flyTo(m, focus, focus.zoom ?? Math.max(currentZoom(m), 15));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // ── Зоны ───────────────────────────────────────────────────────────────
  const zoneList = zones?.zones ?? null;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.removeOverlays(zoneOverlays.current);
    zoneOverlays.current = (zoneList ?? []).map((z) => circle(z.lat, z.lon, z.radiusM, circleStyle("#2563eb", 0.18, "#60a5fa")));
    m.addOverlays(zoneOverlays.current);
    if (!zoneList) {
      zonesFitted.current = false;
      return;
    }
    // Вкладку открыли — один раз показать все зоны (дальше человек водит сам).
    if (zonesFitted.current || zoneList.length === 0) return;
    zonesFitted.current = true;
    fitBounds(m, zonesBounds(zoneList)!, 14, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, zoneList]);

  const draft = zones?.draft ?? null;
  const draftLat = draft?.lat;
  const draftLon = draft?.lon;
  const draftR = draft?.radiusM;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    if (draftOverlay.current) m.removeOverlay(draftOverlay.current);
    draftOverlay.current = null;
    const has = draftLat !== undefined && draftLon !== undefined && draftR !== undefined && Number.isFinite(draftLat) && Number.isFinite(draftLon);
    if (has) {
      draftOverlay.current = m.addOverlay(circle(draftLat, draftLon, draftR, circleStyle("#10b981", 0.22, "#34d399", true)));
      if (!draftPin.current) {
        const el = document.createElement("i");
        el.className = "kg-zone-pin";
        draftPin.current = m.addAnnotation(centeredAnnotation(draftLat, draftLon, el));
      } else {
        draftPin.current.coordinate = new mapkit.Coordinate(draftLat, draftLon);
      }
    } else if (draftPin.current) {
      m.removeAnnotation(draftPin.current);
      draftPin.current = null;
    }
  }, [ready, draftLat, draftLon, draftR]);

  // Центр черновика только что задан и он за кадром — подъехать.
  useEffect(() => {
    const m = map.current;
    if (!m || draftLat === undefined || draftLon === undefined || !Number.isFinite(draftLat) || !Number.isFinite(draftLon)) return;
    const c = { lat: draftLat, lon: draftLon };
    if (!regionContains(fromMapkitRegion(m.region), c)) flyTo(m, c, currentZoom(m));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftLat, draftLon]);

  // ── Трек истории ───────────────────────────────────────────────────────
  const trackPoints = track?.points ?? null;
  const trackCenterLat = track?.center?.lat;
  const trackCenterLon = track?.center?.lon;
  const hasTrack = track !== null;
  const labels = track?.labels;
  // Линия и метки — при каждой смене трека; камера — отдельно и один раз на
  // трек (M3, `trackCameraMove`): минутное обновление двигает центр машины,
  // и прежде каждое обновление вписывало трек заново.
  const trackCamera = useRef<readonly TrackPoint[] | "center" | null>(null);
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    m.removeOverlays(trackOverlays.current);
    m.removeAnnotations(trackDots.current);
    trackOverlays.current = [];
    trackDots.current = [];
    const pts = trackPoints ?? [];
    if (pts.length > 1) {
      const coords = pts.map((p) => new mapkit.Coordinate(p.lat, p.lon));
      // Тёмная обводка под линией трека: на светлых дорогах зелёная линия без неё теряется.
      const casing = new mapkit.PolylineOverlay(coords, {
        enabled: false,
        style: new mapkit.Style({ strokeColor: "#0b1220", strokeOpacity: 0.7, lineWidth: 6, lineJoin: "round", lineCap: "round" }),
      });
      const line = new mapkit.PolylineOverlay(coords, {
        enabled: false,
        style: new mapkit.Style({ strokeColor: "#10b981", lineWidth: 3, lineJoin: "round", lineCap: "round" }),
      });
      trackOverlays.current = [casing, line];
      m.addOverlays(trackOverlays.current);
    }
    if (!hasTrack || !labels || pts.length === 0) return;
    trackDots.current.push(centeredAnnotation(pts[0].lat, pts[0].lon, dot("#10b981", labels.start)));
    const last = pts[pts.length - 1];
    if (pts.length > 1) trackDots.current.push(centeredAnnotation(last.lat, last.lon, dot("#ef4444", labels.end)));
    m.addAnnotations(trackDots.current);
  }, [ready, hasTrack, trackPoints, labels]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    if (!hasTrack) {
      trackCamera.current = null;
      return;
    }
    const hasCenter = trackCenterLat !== undefined && trackCenterLon !== undefined;
    const move = trackCameraMove(trackCamera.current, trackPoints, hasCenter);
    if (move === "fit") {
      const b = trackBounds(trackPoints ?? []);
      if (!b) return;
      trackCamera.current = trackPoints;
      fitBounds(m, b, 15, true, 36);
    } else if (move === "fly" && hasCenter) {
      trackCamera.current = "center";
      flyTo(m, { lat: trackCenterLat, lon: trackCenterLon }, Math.max(currentZoom(m), 13));
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready, hasTrack, trackPoints, trackCenterLat, trackCenterLon]);

  if (kit.status === "failed") return <MapUnavailable onRetry={kit.retry} />;
  // Родитель уже absolute inset-0, здесь достаточно заполнить его.
  return <div ref={box} className="kg-map h-full w-full" />;
}
