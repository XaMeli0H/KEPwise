"use client";

// Маленькая карта с одной отметкой — «это то место?» (владелец 30.09: место ДТП
// из трекера показывать на карте, чтобы точно знать, что локация та). Подложка,
// тема и загрузка — те же, что у живой карты KEPgeo (Apple Maps, mapkit-client).
// Грузится через next/dynamic без SSR: MapKit живёт только в браузере.
import { useEffect, useRef, useState } from "react";
import { regionAt } from "@/lib/maps/camera";
import { applyTheme, baseMapOptions, toMapkitRegion, useDarkTheme, useMapkit } from "@/lib/maps/mapkit-client";
import { coverUntilTiles } from "@/lib/maps/tiles-settled";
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
  // Отмена ожидания плиток и тема, под которую холст сейчас скрыт или показан.
  const uncover = useRef<(() => void) | null>(null);
  const coveredDark = useRef(dark);

  const kitReady = kit.status === "ready";
  useEffect(() => {
    if (!kitReady || !box.current || map.current) return;
    const el = box.current;
    const m = new mapkit.Map(el, baseMapOptions(darkRef.current));
    // Плиток ещё нет: холст скрыт до первой порции — цвет суши вместо серой сетки Apple.
    coveredDark.current = darkRef.current;
    uncover.current = coverUntilTiles(el);
    marker.current = new mapkit.MarkerAnnotation(new mapkit.Coordinate(lat, lon), { color: "#ef4444", enabled: false });
    m.addAnnotation(marker.current);
    map.current = m;
    setReady(true);
    return () => {
      uncover.current?.();
      uncover.current = null;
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
    const m = map.current;
    const el = box.current;
    if (!m || !el) return;
    applyTheme(m, dark);
    if (coveredDark.current === dark) return;
    // Тема сменилась при открытой карте: плитки грузятся заново — холст прячем, как при
    // создании. Карта ещё не проявилась — ждём по её правилу дальше.
    coveredDark.current = dark;
    const pendingNew = el.getAttribute("data-kw-tiles") === "wait";
    uncover.current?.();
    uncover.current = coverUntilTiles(el, pendingNew ? "new" : "swap");
  }, [dark, ready]);

  return (
    <div role="img" aria-label={label} className="h-48 w-full overflow-hidden rounded-xl border border-border">
      {kit.status === "failed" ? <MapUnavailable onRetry={kit.retry} /> : <div ref={box} className="kw-map kw-map-plain h-full w-full" />}
    </div>
  );
}
