"use client";

// Карта зон KEPgeo (этап 5): круги зон слоями GeoJSON поверх той же подложки,
// что у живой карты (стиль, воркер и запасной центр — из live-map.tsx), точки
// машин серыми кружками для ориентира, и режим «указать на карте»: нажатие
// отдаёт координаты, черновик рисуется своим кругом, пока человек крутит радиус.
// Только клиент: MapLibre трогает window.
import "maplibre-gl/dist/maplibre-gl.css";
import { AttributionControl, LngLatBounds, Map as MlMap, Marker, setWorkerUrl, type GeoJSONSource, type MapMouseEvent } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { circlePolygon, zonesGeoJson, type KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { FALLBACK_CENTER, STYLE_URL, WORKER_URL } from "./live-map";

export interface ZoneMapVehicle {
  externalId: string;
  plate: string;
  lat: number;
  lon: number;
}

export interface ZoneDraft {
  lat: number;
  lon: number;
  radiusM: number;
}

const EMPTY: GeoJSON.FeatureCollection = { type: "FeatureCollection", features: [] };

function vehiclesGeoJson(vehicles: readonly ZoneMapVehicle[]): GeoJSON.FeatureCollection {
  return {
    type: "FeatureCollection",
    features: vehicles.map((v) => ({
      type: "Feature",
      properties: { id: v.externalId, plate: v.plate },
      geometry: { type: "Point", coordinates: [v.lon, v.lat] },
    })),
  };
}

/** Зум, при котором круг заданного радиуса занимает примерно треть экрана. */
function zoomForRadius(radiusM: number, lat: number): number {
  // Метров на пиксель на зуме 0 по экватору — 156 543; хотим круг ~120 px радиуса.
  const mpp = (radiusM / 120) / Math.cos((lat * Math.PI) / 180);
  return Math.max(8, Math.min(17, Math.log2(156_543 / mpp)));
}

export function ZoneMap({
  zones,
  vehicles,
  draft,
  pickMode,
  onPick,
  focus,
}: {
  zones: KepgeoZone[];
  vehicles: ZoneMapVehicle[];
  /** Круг, который сейчас правят/создают; `lat/lon` NaN — центра ещё нет. */
  draft: ZoneDraft | null;
  /** Нажатие на карту задаёт центр черновика. */
  pickMode: boolean;
  onPick: (lat: number, lon: number) => void;
  /** Зона, к которой надо подлететь; меняется — летим. */
  focus: { id: string; at: number } | null;
}) {
  const box = useRef<HTMLDivElement>(null);
  const map = useRef<MlMap | null>(null);
  const ready = useRef(false);
  const fitted = useRef(false);
  const draftMarker = useRef<Marker | null>(null);
  // Обработчики держим в ref: слушатель карты вешается один раз при создании.
  const pickRef = useRef({ pickMode, onPick });
  pickRef.current = { pickMode, onPick };
  const latest = useRef({ zones, vehicles, draft });
  latest.current = { zones, vehicles, draft };

  useEffect(() => {
    if (!box.current || map.current) return;
    setWorkerUrl(WORKER_URL);
    const m = new MlMap({ container: box.current, style: STYLE_URL, center: FALLBACK_CENTER, zoom: 10, attributionControl: false });
    m.addControl(new AttributionControl({ compact: true }), "top-left");
    m.on("load", () => {
      m.addSource("kg-zones", { type: "geojson", data: zonesGeoJson(latest.current.zones) });
      m.addSource("kg-draft", { type: "geojson", data: EMPTY });
      m.addSource("kg-vehicles", { type: "geojson", data: vehiclesGeoJson(latest.current.vehicles) });
      m.addLayer({ id: "kg-zones-fill", type: "fill", source: "kg-zones", paint: { "fill-color": "#2563eb", "fill-opacity": 0.18 } });
      m.addLayer({ id: "kg-zones-line", type: "line", source: "kg-zones", paint: { "line-color": "#60a5fa", "line-width": 2 } });
      m.addLayer({ id: "kg-draft-fill", type: "fill", source: "kg-draft", paint: { "fill-color": "#10b981", "fill-opacity": 0.22 } });
      m.addLayer({ id: "kg-draft-line", type: "line", source: "kg-draft", paint: { "line-color": "#34d399", "line-width": 2, "line-dasharray": [2, 1.5] } });
      m.addLayer({
        id: "kg-vehicles-dot",
        type: "circle",
        source: "kg-vehicles",
        paint: { "circle-radius": 5, "circle-color": "#9aa7bd", "circle-stroke-color": "#0d1220", "circle-stroke-width": 1.5 },
      });
      ready.current = true;
      applyDraft(m, latest.current.draft);
      fitOnce(m, latest.current.zones, latest.current.vehicles);
    });
    m.on("click", (e: MapMouseEvent) => {
      if (!pickRef.current.pickMode) return;
      pickRef.current.onPick(e.lngLat.lat, e.lngLat.lng);
    });
    map.current = m;
    return () => {
      draftMarker.current?.remove();
      draftMarker.current = null;
      m.remove();
      map.current = null;
      ready.current = false;
      fitted.current = false;
    };
  }, []);

  function fitOnce(m: MlMap, zs: readonly KepgeoZone[], vs: readonly ZoneMapVehicle[]) {
    if (fitted.current) return;
    const b = new LngLatBounds();
    for (const z of zs) {
      const ring = circlePolygon(z.lat, z.lon, z.radiusM, {}, 16).geometry.coordinates[0];
      for (const c of ring) b.extend(c);
    }
    if (zs.length === 0) for (const v of vs) b.extend([v.lon, v.lat]);
    if (b.isEmpty()) return;
    fitted.current = true;
    m.fitBounds(b, { padding: 40, maxZoom: 14, duration: 0 });
  }

  function applyDraft(m: MlMap, d: ZoneDraft | null) {
    const src = m.getSource("kg-draft") as GeoJSONSource | undefined;
    if (!src) return;
    const has = d !== null && Number.isFinite(d.lat) && Number.isFinite(d.lon);
    src.setData(has ? { type: "FeatureCollection", features: [circlePolygon(d.lat, d.lon, d.radiusM)] } : EMPTY);
    if (has) {
      if (!draftMarker.current) {
        const el = document.createElement("i");
        el.className = "kg-zone-pin";
        draftMarker.current = new Marker({ element: el, anchor: "center" }).setLngLat([d.lon, d.lat]).addTo(m);
      } else {
        draftMarker.current.setLngLat([d.lon, d.lat]);
      }
    } else if (draftMarker.current) {
      draftMarker.current.remove();
      draftMarker.current = null;
    }
  }

  useEffect(() => {
    const m = map.current;
    if (!m || !ready.current) return;
    (m.getSource("kg-zones") as GeoJSONSource | undefined)?.setData(zonesGeoJson(zones));
    (m.getSource("kg-vehicles") as GeoJSONSource | undefined)?.setData(vehiclesGeoJson(vehicles));
    fitOnce(m, zones, vehicles);
  }, [zones, vehicles]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready.current) return;
    applyDraft(m, draft);
  }, [draft]);

  // Курсор-прицел в режиме выбора: на десктопе видно, что карта ждёт нажатия.
  useEffect(() => {
    const m = map.current;
    if (!m) return;
    m.getCanvas().style.cursor = pickMode ? "crosshair" : "";
  }, [pickMode]);

  useEffect(() => {
    const m = map.current;
    if (!m || !focus) return;
    const z = zones.find((x) => x.id === focus.id);
    if (!z) return;
    m.flyTo({ center: [z.lon, z.lat], zoom: zoomForRadius(z.radiusM, z.lat), duration: 500 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // Когда центр черновика только что задан — подъехать к нему, если он за кадром.
  useEffect(() => {
    const m = map.current;
    if (!m || !draft || !Number.isFinite(draft.lat)) return;
    if (!m.getBounds().contains([draft.lon, draft.lat])) m.flyTo({ center: [draft.lon, draft.lat], duration: 400 });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draft?.lat, draft?.lon]);

  return <div ref={box} className="h-full w-full" />;
}
