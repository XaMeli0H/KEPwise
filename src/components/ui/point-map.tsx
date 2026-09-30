"use client";

// Маленькая карта с одной отметкой — «это то место?» (владелец 30.09: место ДТП
// из трекера показывать на карте, чтобы точно знать, что локация та). Подложка
// и воркер — те же, что у живой карты KEPgeo (свой стиль, воркер из public).
// Грузится через next/dynamic без SSR: MapLibre живёт только в браузере.
import "maplibre-gl/dist/maplibre-gl.css";
import { AttributionControl, Map as MlMap, Marker, setWorkerUrl } from "maplibre-gl";
import { useEffect, useRef } from "react";
import { STYLE_URL, WORKER_URL } from "@/components/kepgeo/live-map";

export function PointMap({ lat, lon, label }: { lat: number; lon: number; label: string }) {
  const box = useRef<HTMLDivElement | null>(null);
  const map = useRef<MlMap | null>(null);
  const marker = useRef<Marker | null>(null);

  useEffect(() => {
    if (!box.current || map.current) return;
    setWorkerUrl(WORKER_URL);
    const m = new MlMap({ container: box.current, style: STYLE_URL, center: [lon, lat], zoom: 16, attributionControl: false });
    m.addControl(new AttributionControl({ compact: true }), "bottom-left");
    marker.current = new Marker({ color: "#ef4444" }).setLngLat([lon, lat]).addTo(m);
    map.current = m;
    return () => {
      m.remove();
      map.current = null;
      marker.current = null;
    };
    // Точка меняется эффектом ниже — карта создаётся один раз.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    marker.current?.setLngLat([lon, lat]);
    map.current?.jumpTo({ center: [lon, lat] });
  }, [lat, lon]);

  return <div ref={box} role="img" aria-label={label} className="h-48 w-full overflow-hidden rounded-xl border border-border" />;
}
