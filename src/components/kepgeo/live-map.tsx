"use client";

// Карта MapLibre с маркерами машин. Только клиент: MapLibre трогает window.
// Подложка — свой стиль «kepwise-dark» (public/maplibre, основа OpenFreeMap
// dark, палитра под чёрное стекло; выбор владельца 25.09). Стиль отдаём со
// своего домена — один хост меньше на старте; тайлы, шрифты и спрайты пока с
// OpenFreeMap (бесплатно, без ключа, коммерческое ОК). Переезд тайлов на VPS
// KEPgeo — правка sources в этом JSON, код не меняется.
// Атрибуция OpenFreeMap/OSM обязательна по лицензии — сидит в самом стиле.
import "maplibre-gl/dist/maplibre-gl.css";
import { AttributionControl, LngLatBounds, Map as MlMap, Marker, setWorkerUrl } from "maplibre-gl";
import { useEffect, useRef } from "react";
import type { MapPoint, MapPointState } from "@/lib/telematics/map";

export const STYLE_URL = "/maplibre/kepwise-dark.json";
// Воркер MapLibre — отдельный ES-модуль пакета; Turbopack при сборке терял его
// адрес («Worker failed to load»), и карта оставалась пустой без единой ошибки
// на экране. Поэтому воркер и его общий модуль лежат копией в public/maplibre,
// а сторож maplibre-worker.test.ts сверяет копию с пакетом при каждом прогоне.
export const WORKER_URL = "/maplibre/maplibre-gl-worker.mjs";
// Берлин: пока нет ни одной точки — так карта не пустая серая, а город.
export const FALLBACK_CENTER: [number, number] = [13.405, 52.52];

const COLOR: Record<MapPointState, string> = {
  moving: "#10b981",
  parked: "#2563eb",
  stale: "#f59e0b",
};

function markerElement(p: MapPoint, picked: boolean): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  const color = p.unmatched ? "#9aa7bd" : COLOR[p.state];
  el.className = "kg-marker";
  el.dataset.state = p.unmatched ? "unknown" : p.state;
  if (picked) el.dataset.on = "1";
  el.style.setProperty("--kg", color);
  // Подпись — номер парка, у чужой точки — госномер провайдера.
  el.textContent = p.fleetNumber ?? p.plate;
  el.setAttribute("aria-label", p.plate);
  // Едущая машина смотрит по курсу; у стоящей курс — с последней поездки,
  // поэтому стрелка только у едущих.
  if (p.state === "moving" && p.courseDeg !== null && !p.unmatched) {
    const arrow = document.createElement("i");
    arrow.className = "kg-marker-arrow";
    arrow.style.transform = `rotate(${p.courseDeg}deg)`;
    el.appendChild(arrow);
  }
  return el;
}

export function LiveMap({
  points,
  picked,
  onPick,
  locateAt,
}: {
  points: MapPoint[];
  picked: string | null;
  onPick: (externalId: string) => void;
  /** Координаты «Где я» — карта туда летит, когда меняются. */
  locateAt: { lat: number; lon: number; at: number } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<globalThis.Map<string, Marker>>(new globalThis.Map());
  const fitted = useRef(false);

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
    map.current = m;
    const known = markers.current;
    return () => {
      m.remove();
      map.current = null;
      known.clear();
      fitted.current = false;
    };
  }, []);

  // Маркеры: пересоздаём только изменившиеся, остальные двигаем.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    const seen = new Set<string>();
    for (const p of points) {
      seen.add(p.externalId);
      const el = markerElement(p, picked === p.externalId);
      el.addEventListener("click", () => onPick(p.externalId));
      const prev = markers.current.get(p.externalId);
      if (prev) prev.remove();
      const mk = new Marker({ element: el, anchor: "center" }).setLngLat([p.lon, p.lat]).addTo(m);
      markers.current.set(p.externalId, mk);
    }
    for (const [id, mk] of markers.current) {
      if (!seen.has(id)) {
        mk.remove();
        markers.current.delete(id);
      }
    }
    // Первый раз — показать весь парк; дальше карту не дёргаем: человек мог
    // её сдвинуть, и прыжок на каждое обновление раздражает.
    if (!fitted.current && points.length > 0) {
      fitted.current = true;
      const b = new LngLatBounds();
      for (const p of points) b.extend([p.lon, p.lat]);
      // Шторка закрывает нижнюю половину: парк должен уместиться над ней.
      const h = m.getContainer().clientHeight;
      m.fitBounds(b, { padding: { top: 90, bottom: Math.round(h * 0.55), left: 40, right: 40 }, maxZoom: 14, duration: 0 });
    }
  }, [points, picked, onPick]);

  // Выбранная машина — наехать.
  useEffect(() => {
    const m = map.current;
    if (!m || !picked) return;
    const p = points.find((x) => x.externalId === picked);
    if (!p) return;
    m.flyTo({ center: [p.lon, p.lat], zoom: Math.max(m.getZoom(), 15), offset: [0, -140], duration: 600 });
  }, [picked, points]);

  useEffect(() => {
    const m = map.current;
    if (!m || !locateAt) return;
    m.flyTo({ center: [locateAt.lon, locateAt.lat], zoom: 15, duration: 600 });
  }, [locateAt]);

  // Не absolute: CSS MapLibre ставит контейнеру position: relative и перебил
  // бы inset-0 — блок остался бы без высоты (так и было при первом прогоне).
  // Родитель уже absolute inset-0, здесь достаточно заполнить его.
  return <div ref={box} className="h-full w-full" />;
}
