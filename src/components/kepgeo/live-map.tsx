"use client";

// Карта MapLibre с маркерами машин. Только клиент: MapLibre трогает window.
// Подложка — свой стиль «kepwise-dark» (public/maplibre, основа OpenFreeMap
// dark, палитра под чёрное стекло; выбор владельца 25.09). Стиль отдаём со
// своего домена — один хост меньше на старте; тайлы, шрифты и спрайты пока с
// OpenFreeMap (бесплатно, без ключа, коммерческое ОК). Переезд тайлов на VPS
// KEPgeo — правка sources в этом JSON, код не меняется.
// Атрибуция OpenFreeMap/OSM обязательна по лицензии — сидит в самом стиле.
//
// С 27.09 это ЕДИНСТВЕННАЯ карта раздела: зоны (круги, выбор центра) и трек
// истории рисуются слоями поверх неё, пока открыта их вкладка шторки, — карта
// не пересоздаётся при переключении разделов. Шторка закрывает низ карты, но
// не меняет её размер: `resize()` не нужен, а полёты и «уместить всех»
// учитывают высоту шторки отступом (`bottomInset`), который меняется только
// после отпускания шторки, не на каждом кадре.
import "maplibre-gl/dist/maplibre-gl.css";
import { AttributionControl, LngLatBounds, Map as MlMap, Marker, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import { markerSignature, pointLook, type MapPoint, type PointLook } from "@/lib/telematics/map";
import { circlePolygon, zonesGeoJson, type KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { trackBounds, trackCameraMove, type TrackPoint } from "@/lib/telematics/kepgeo-history";

export const STYLE_URL = "/maplibre/kepwise-dark.json";
// Воркер MapLibre — отдельный ES-модуль пакета; Turbopack при сборке терял его
// адрес («Worker failed to load»), и карта оставалась пустой без единой ошибки
// на экране. Поэтому воркер и его общий модуль лежат копией в public/maplibre,
// а сторож maplibre-worker.test.ts сверяет копию с пакетом при каждом прогоне.
export const WORKER_URL = "/maplibre/maplibre-gl-worker.mjs";
// Берлин: пока нет ни одной точки — так карта не пустая серая, а город.
export const FALLBACK_CENTER: [number, number] = [13.405, 52.52];

// «Нет свежих данных» — серый, не жёлтый (решение владельца 28.09): молчащий
// трекер — не тревога.
const COLOR: Record<PointLook, string> = {
  moving: "#10b981",
  parked: "#2563eb",
  quiet: "#7b8494",
};

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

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

/**
 * Отступы «уместить» и сдвиг полёта под шторку: видимая часть карты — над
 * шторкой, туда и ставим центр. Шторка почти во весь экран — отступ не больше
 * 70 % высоты, иначе MapLibre отказывается считать (отступы больше карты).
 */
function insetFor(m: MlMap, bottomInset: number): number {
  const h = m.getContainer().clientHeight;
  return Math.max(0, Math.min(Math.round(bottomInset), Math.round(h * 0.7)));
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
}: {
  points: MapPoint[];
  picked: string | null;
  onPick: (externalId: string) => void;
  /** Координаты «Где я» — карта туда летит, когда меняются. */
  locateAt: { lat: number; lon: number; at: number } | null;
  /** Высота шторки в px — закрытая ею часть карты (обновляется после отпускания). */
  bottomInset: number;
  zones: ZonesOverlay | null;
  track: TrackOverlay | null;
  focus: MapFocus | null;
  /** Нажатие на пустую карту (выбор центра зоны). */
  onMapClick?: (lat: number, lon: number) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<globalThis.Map<string, { marker: Marker; sig: string }>>(new globalThis.Map());
  const fitted = useRef(false);
  const zonesFitted = useRef(false);
  const draftMarker = useRef<Marker | null>(null);
  const trackMarkers = useRef<Marker[]>([]);
  // Источники и слои можно добавлять только после загрузки стиля.
  const [ready, setReady] = useState(false);
  // Обработчики и отступ — в ref: слушатели карты вешаются один раз.
  const clickRef = useRef(onMapClick);
  const insetRef = useRef(bottomInset);
  const pickRef = useRef(false);
  const onPickRef = useRef(onPick);
  useEffect(() => {
    onPickRef.current = onPick;
    clickRef.current = onMapClick;
    insetRef.current = bottomInset;
    pickRef.current = Boolean(zones?.pick);
  });

  useEffect(() => {
    if (!box.current || map.current) return;
    setWorkerUrl(WORKER_URL);
    const m = new MlMap({
      container: box.current,
      style: STYLE_URL,
      center: FALLBACK_CENTER,
      zoom: 10,
      attributionControl: false,
    });
    // Кнопок ± нет: на телефоне масштаб — щипком, а справа стоят свои круглые
    // кнопки. Атрибуция OSM обязательна и должна быть видна — слева сверху,
    // где её не закрывает шторка.
    m.addControl(new AttributionControl({ compact: true }), "top-left");
    m.on("load", () => {
      m.addSource("kg-zones", { type: "geojson", data: EMPTY });
      m.addSource("kg-draft", { type: "geojson", data: EMPTY });
      m.addSource("kg-track", { type: "geojson", data: EMPTY });
      m.addLayer({ id: "kg-zones-fill", type: "fill", source: "kg-zones", paint: { "fill-color": "#2563eb", "fill-opacity": 0.18 } });
      m.addLayer({ id: "kg-zones-line", type: "line", source: "kg-zones", paint: { "line-color": "#60a5fa", "line-width": 2 } });
      m.addLayer({ id: "kg-draft-fill", type: "fill", source: "kg-draft", paint: { "fill-color": "#10b981", "fill-opacity": 0.22 } });
      m.addLayer({ id: "kg-draft-line", type: "line", source: "kg-draft", paint: { "line-color": "#34d399", "line-width": 2, "line-dasharray": [2, 1.5] } });
      // Тёмная обводка под линией трека: на светлых дорогах зелёная линия без неё теряется.
      m.addLayer({
        id: "kg-track-casing",
        type: "line",
        source: "kg-track",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#0b1220", "line-width": 6, "line-opacity": 0.7 },
      });
      m.addLayer({
        id: "kg-track-line",
        type: "line",
        source: "kg-track",
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#10b981", "line-width": 3 },
      });
      setReady(true);
    });
    m.on("click", (e: MapMouseEvent) => {
      if (!pickRef.current) return;
      clickRef.current?.(e.lngLat.lat, e.lngLat.lng);
    });
    map.current = m;
    const known = markers.current;
    return () => {
      draftMarker.current?.remove();
      draftMarker.current = null;
      for (const mk of trackMarkers.current) mk.remove();
      trackMarkers.current = [];
      m.remove();
      map.current = null;
      known.clear();
      fitted.current = false;
      zonesFitted.current = false;
      setReady(false);
    };
  }, []);

  // Маркеры: пересоздаём только изменившиеся (подпись вида), остальные двигаем.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const seen = new Set<string>();
    for (const p of points) {
      seen.add(p.externalId);
      const sig = markerSignature(p, picked === p.externalId);
      const prev = markers.current.get(p.externalId);
      if (prev && prev.sig === sig) {
        prev.marker.setLngLat([p.lon, p.lat]);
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
      prev?.marker.remove();
      const mk = new Marker({ element: el, anchor: "center" }).setLngLat([p.lon, p.lat]).addTo(m);
      markers.current.set(id, { marker: mk, sig });
    }
    for (const [id, { marker }] of markers.current) {
      if (!seen.has(id)) {
        marker.remove();
        markers.current.delete(id);
      }
    }
    // Первый раз — показать весь парк; дальше карту не дёргаем: человек мог
    // её сдвинуть, и прыжок на каждое обновление раздражает.
    if (!fitted.current && points.length > 0) {
      fitted.current = true;
      const b = new LngLatBounds();
      for (const p of points) b.extend([p.lon, p.lat]);
      // Шторка закрывает низ карты: парк должен уместиться над ней.
      m.fitBounds(b, { padding: { top: 90, bottom: insetFor(m, insetRef.current) + 24, left: 40, right: 40 }, maxZoom: 14, duration: 0 });
    }
  }, [points, picked]);

  // В режиме выбора центра маркеры «прозрачны» для нажатий, курсор — прицел.
  const pickMode = Boolean(zones?.pick);
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.getCanvas().style.cursor = pickMode ? "crosshair" : "";
    for (const { marker } of markers.current.values()) marker.getElement().style.pointerEvents = pickMode ? "none" : "";
  }, [pickMode, points]);

  // Выбранная машина — наехать (центр — в видимую над шторкой часть).
  useEffect(() => {
    const m = map.current;
    if (!m || !picked) return;
    const p = points.find((x) => x.externalId === picked);
    if (!p) return;
    m.flyTo({ center: [p.lon, p.lat], zoom: Math.max(m.getZoom(), 15), offset: [0, -insetFor(m, insetRef.current) / 2], duration: 600 });
    // Только при смене выбора: новая порция точек не должна снова тащить карту.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [picked]);

  useEffect(() => {
    const m = map.current;
    if (!m || !locateAt) return;
    m.flyTo({ center: [locateAt.lon, locateAt.lat], zoom: 15, offset: [0, -insetFor(m, insetRef.current) / 2], duration: 600 });
  }, [locateAt]);

  useEffect(() => {
    const m = map.current;
    if (!m || !focus) return;
    m.flyTo({
      center: [focus.lon, focus.lat],
      zoom: focus.zoom ?? Math.max(m.getZoom(), 15),
      offset: [0, -insetFor(m, insetRef.current) / 2],
      duration: 600,
    });
  }, [focus]);

  // ── Зоны ───────────────────────────────────────────────────────────────
  const zoneList = zones?.zones ?? null;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    (m.getSource("kg-zones") as GeoJSONSource | undefined)?.setData(zoneList ? zonesGeoJson(zoneList) : EMPTY);
    if (!zoneList) {
      zonesFitted.current = false;
      return;
    }
    // Вкладку открыли — один раз показать все зоны (дальше человек водит сам).
    if (zonesFitted.current || zoneList.length === 0) return;
    zonesFitted.current = true;
    const b = new LngLatBounds();
    for (const z of zoneList) for (const c of circlePolygon(z.lat, z.lon, z.radiusM, {}, 16).geometry.coordinates[0]) b.extend(c);
    m.fitBounds(b, { padding: { top: 90, bottom: insetFor(m, insetRef.current) + 24, left: 40, right: 40 }, maxZoom: 14, duration: 500 });
  }, [ready, zoneList]);

  const draft = zones?.draft ?? null;
  const draftLat = draft?.lat;
  const draftLon = draft?.lon;
  const draftR = draft?.radiusM;
  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    const src = m.getSource("kg-draft") as GeoJSONSource | undefined;
    const has = draftLat !== undefined && draftLon !== undefined && draftR !== undefined && Number.isFinite(draftLat) && Number.isFinite(draftLon);
    src?.setData(has ? { type: "FeatureCollection", features: [circlePolygon(draftLat, draftLon, draftR)] } : EMPTY);
    if (has) {
      if (!draftMarker.current) {
        const el = document.createElement("i");
        el.className = "kg-zone-pin";
        draftMarker.current = new Marker({ element: el, anchor: "center" }).setLngLat([draftLon, draftLat]).addTo(m);
      } else {
        draftMarker.current.setLngLat([draftLon, draftLat]);
      }
    } else if (draftMarker.current) {
      draftMarker.current.remove();
      draftMarker.current = null;
    }
  }, [ready, draftLat, draftLon, draftR]);

  // Центр черновика только что задан и он за кадром — подъехать.
  useEffect(() => {
    const m = map.current;
    if (!m || draftLat === undefined || draftLon === undefined || !Number.isFinite(draftLat) || !Number.isFinite(draftLon)) return;
    if (!m.getBounds().contains([draftLon, draftLat])) m.flyTo({ center: [draftLon, draftLat], offset: [0, -insetFor(m, insetRef.current) / 2], duration: 400 });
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
    for (const mk of trackMarkers.current) mk.remove();
    trackMarkers.current = [];
    const coords = (trackPoints ?? []).map((p) => [p.lon, p.lat] as [number, number]);
    (m.getSource("kg-track") as GeoJSONSource | undefined)?.setData(
      coords.length > 1 ? { type: "FeatureCollection", features: [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] } : EMPTY,
    );
    if (!hasTrack || !labels || coords.length === 0) return;
    trackMarkers.current.push(new Marker({ element: dot("#10b981", labels.start), anchor: "center" }).setLngLat(coords[0]).addTo(m));
    if (coords.length > 1) trackMarkers.current.push(new Marker({ element: dot("#ef4444", labels.end), anchor: "center" }).setLngLat(coords[coords.length - 1]).addTo(m));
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
      const pad = { top: 90, bottom: insetFor(m, insetRef.current) + 24, left: 36, right: 36 };
      m.fitBounds([[b.minLon, b.minLat], [b.maxLon, b.maxLat]], { padding: pad, maxZoom: 15, duration: 500 });
    } else if (move === "fly" && hasCenter) {
      trackCamera.current = "center";
      m.flyTo({ center: [trackCenterLon, trackCenterLat], zoom: Math.max(m.getZoom(), 13), offset: [0, -insetFor(m, insetRef.current) / 2], duration: 500 });
    }
  }, [ready, hasTrack, trackPoints, trackCenterLat, trackCenterLon]);

  // Не absolute: CSS MapLibre ставит контейнеру position: relative и перебил
  // бы inset-0 — блок остался бы без высоты (так и было при первом прогоне).
  // Родитель уже absolute inset-0, здесь достаточно заполнить его.
  return <div ref={box} className="h-full w-full" />;
}
