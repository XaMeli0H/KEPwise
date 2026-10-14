"use client";

// Маленькая карта с одной отметкой — «это то место?» (владелец 30.09: место ДТП
// из трекера показывать на карте, чтобы точно знать, что локация та). Подложка,
// тема и загрузка — те же, что у живой карты KEPgeo (Apple Maps, mapkit-client).
// Грузится через next/dynamic без SSR: MapKit живёт только в браузере.
import { useEffect, useRef, useState } from "react";
import { regionAt } from "@/lib/maps/camera";
import { applyTheme, baseMapOptions, toMapkitRegion, useDarkTheme, useMapkit } from "@/lib/maps/mapkit-client";
import { MapUnavailable } from "@/components/ui/map-unavailable";

export function PointMap({ lat, lon, label }: { lat: number; lon: number; label: string }) {
  const kit = useMapkit();
  const dark = useDarkTheme();
  const box = useRef<HTMLDivElement | null>(null);
  const map = useRef<mapkit.Map | null>(null);
  const marker = useRef<mapkit.MarkerAnnotation | null>(null);
  const [ready, setReady] = useState(false);
  const darkRef = useRef(dark);
  useEffect(() => {
    darkRef.current = dark;
  });

  const kitReady = kit.status === "ready";
  useEffect(() => {
    if (!kitReady || !box.current || map.current) return;
    const el = box.current;
    const m = new mapkit.Map(el, baseMapOptions(darkRef.current));
    marker.current = new mapkit.MarkerAnnotation(new mapkit.Coordinate(lat, lon), { color: "#ef4444", enabled: false });
    m.addAnnotation(marker.current);
    map.current = m;
    setReady(true);
    return () => {
      m.destroy();
      map.current = null;
      marker.current = null;
      setReady(false);
    };
    // Точка меняется эффектом ниже — карта создаётся один раз.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kitReady]);

  useEffect(() => {
    const m = map.current;
    if (!m || !ready) return;
    if (marker.current) marker.current.coordinate = new mapkit.Coordinate(lat, lon);
    const el = m.element as HTMLElement;
    m.setRegionAnimated(toMapkitRegion(regionAt({ lat, lon }, 16, { w: el.clientWidth, h: el.clientHeight })), false);
  }, [ready, lat, lon]);

  useEffect(() => {
    if (map.current) applyTheme(map.current, dark);
  }, [dark, ready]);

  return (
    <div role="img" aria-label={label} className="h-48 w-full overflow-hidden rounded-xl border border-border">
      {kit.status === "failed" ? <MapUnavailable onRetry={kit.retry} /> : <div ref={box} className="h-full w-full" />}
    </div>
  );
}
