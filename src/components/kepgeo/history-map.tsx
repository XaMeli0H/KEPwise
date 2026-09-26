"use client";

// Карта трека для истории машины (этап 3): та же подложка и воркер, что у
// живой карты (`live-map.tsx`), поверх — линия трека, точки старта и финиша,
// а без трека — текущее положение машины, чтобы карта не была пустым городом.
// Только клиент: MapLibre трогает window.
import "maplibre-gl/dist/maplibre-gl.css";
import { AttributionControl, Map as MlMap, Marker, setWorkerUrl, type GeoJSONSource } from "maplibre-gl";
import { useEffect, useRef, useState } from "react";
import type { TrackPoint } from "@/lib/telematics/kepgeo-history";
import { trackBounds } from "@/lib/telematics/kepgeo-history";
import { FALLBACK_CENTER, STYLE_URL, WORKER_URL } from "./live-map";

const SOURCE = "kg-track";
const LAYER_LINE = "kg-track-line";
const LAYER_CASING = "kg-track-casing";

/** Точка старта/финиша или текущее положение — маленький круг цветом смысла. */
function dot(color: string, label: string): HTMLElement {
  const el = document.createElement("i");
  el.className = "kg-hist-dot";
  el.style.setProperty("--kg", color);
  el.setAttribute("aria-label", label);
  el.setAttribute("role", "img");
  return el;
}

export function HistoryMap({
  points,
  center,
  focus,
  labels,
}: {
  /** Точки трека; null — трек выключен или не запрошен. */
  points: TrackPoint[] | null;
  /** Где машина сейчас — показываем, пока трека нет. */
  center: { lat: number; lon: number } | null;
  /** «На карте» из списка: карта летит туда, когда меняется `at`. */
  focus: { lat: number; lon: number; at: number } | null;
  labels: { start: string; end: string; now: string };
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const markers = useRef<Marker[]>([]);
  // Источник и слой можно добавлять только после загрузки стиля.
  const [ready, setReady] = useState(false);

  useEffect(() => {
    if (!box.current || map.current) return;
    setWorkerUrl(WORKER_URL);
    const m = new MlMap({
      container: box.current,
      style: STYLE_URL,
      center: center ? [center.lon, center.lat] : FALLBACK_CENTER,
      zoom: 12,
      attributionControl: false,
    });
    m.addControl(new AttributionControl({ compact: true }), "top-left");
    m.on("load", () => setReady(true));
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      markers.current = [];
      setReady(false);
    };
    // Центр — только стартовый; дальше карту ведут трек и «на карте».
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    for (const mk of markers.current) mk.remove();
    markers.current = [];

    const coords = (points ?? []).map((p) => [p.lon, p.lat] as [number, number]);
    const data: GeoJSON.FeatureCollection = {
      type: "FeatureCollection",
      features: coords.length > 1 ? [{ type: "Feature", properties: {}, geometry: { type: "LineString", coordinates: coords } }] : [],
    };
    const src = m.getSource(SOURCE) as GeoJSONSource | undefined;
    if (src) src.setData(data);
    else {
      m.addSource(SOURCE, { type: "geojson", data });
      // Тёмная обводка под линией: на светлых дорогах подложки зелёная линия
      // без неё теряется.
      m.addLayer({
        id: LAYER_CASING,
        type: "line",
        source: SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#0b1220", "line-width": 6, "line-opacity": 0.7 },
      });
      m.addLayer({
        id: LAYER_LINE,
        type: "line",
        source: SOURCE,
        layout: { "line-join": "round", "line-cap": "round" },
        paint: { "line-color": "#10b981", "line-width": 3 },
      });
    }

    const b = trackBounds(points ?? []);
    if (b && coords.length > 0) {
      const first = coords[0];
      const last = coords[coords.length - 1];
      markers.current.push(new Marker({ element: dot("#10b981", labels.start), anchor: "center" }).setLngLat(first).addTo(m));
      if (coords.length > 1) markers.current.push(new Marker({ element: dot("#ef4444", labels.end), anchor: "center" }).setLngLat(last).addTo(m));
      m.fitBounds([[b.minLon, b.minLat], [b.maxLon, b.maxLat]], { padding: 36, maxZoom: 15, duration: 0 });
    } else if (center) {
      markers.current.push(new Marker({ element: dot("#2563eb", labels.now), anchor: "center" }).setLngLat([center.lon, center.lat]).addTo(m));
      m.jumpTo({ center: [center.lon, center.lat], zoom: 13 });
    }
  }, [ready, points, center, labels]);

  useEffect(() => {
    const m = map.current;
    if (!m || !focus) return;
    m.flyTo({ center: [focus.lon, focus.lat], zoom: Math.max(m.getZoom(), 15), duration: 600 });
  }, [focus]);

  return <div ref={box} className="h-full w-full" />;
}
