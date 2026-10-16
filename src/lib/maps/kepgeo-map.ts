// Карта KEPgeo «как у почты» (спек 2026-10-16, § 5.2): приглушённая подложка в
// обеих темах и без чужих точек интереса — стоматологи, отели, фитнес диспетчеру
// не нужны. Только KEPgeo: карта места аварии берёт `baseMapOptions`/`applyTheme`
// как есть — там ориентиры помогают узнать место.
//
// Камера входа (решение владельца В1, 16.10): своя позиция известна — всегда
// открываемся на мне, район ~5 км, парк поверх не вписываем (он — кнопкой
// «Весь автопарк»). Позиции ещё нет — заглушка: последний регион этого человека
// в этой фирме (`last-region.ts`), иначе весь парк. Берлина «на всякий случай»
// больше нет.
import { applyTheme, baseMapOptions } from "./mapkit-client";
import type { Bounds, Region } from "./camera";

/** Размах «района» вокруг меня по широте: ~5 км (1° широты ≈ 111 км). */
export const ME_SPAN_DEG = 0.045;

/**
 * Фильтр «никаких точек интереса». В типах пакета он назван
 * `filterExcludingAllCategories`, а MapKit JS 5.x отдаёт его как
 * `excludingAllCategories`; по имени из типов приходит undefined, и карта
 * молча показывает всё (проверено на 5.81, 16.10). Берём настоящее имя,
 * запасные — имя из типов и явный список категорий.
 */
function excludeAllPoi(): mapkit.PointOfInterestFilter {
  const P = mapkit.PointOfInterestFilter as typeof mapkit.PointOfInterestFilter & { excludingAllCategories?: mapkit.PointOfInterestFilter };
  return P.excludingAllCategories ?? P.filterExcludingAllCategories ?? P.excluding(Object.values(mapkit.PointOfInterestCategory) as mapkit.PointOfInterestCategory[]);
}

export function kepgeoMapOptions(dark: boolean): mapkit.MapConstructorOptions {
  return {
    ...baseMapOptions(dark),
    mapType: mapkit.Map.MapTypes.MutedStandard,
    pointOfInterestFilter: excludeAllPoi(),
  };
}

/** Тема KEPwise сменилась: схема — как у всех карт, подложка остаётся приглушённой. */
export function applyKepgeoTheme(m: mapkit.Map, dark: boolean): void {
  applyTheme(m, dark);
  m.mapType = mapkit.Map.MapTypes.MutedStandard;
}

/** Регион «район вокруг меня»: ~5 км в поперечнике и по широте, и по долготе. */
export function regionAroundMe(me: { lat: number; lon: number }): Region {
  return { lat: me.lat, lon: me.lon, latDelta: ME_SPAN_DEG, lonDelta: ME_SPAN_DEG / Math.cos((me.lat * Math.PI) / 180) };
}

export type EntryCamera = { kind: "me" | "last" | "fleet"; region: Region } | { kind: "none"; region?: undefined };

/**
 * Куда смотрит карта при входе. Для `fleet` регион — сырые границы парка
 * (первый кадр); точное «уместить с отступами под шторку» делает карта.
 */
export function entryCamera(input: { me: { lat: number; lon: number } | null; lastRegion: Region | null; fleet: Bounds | null }): EntryCamera {
  if (input.me) return { kind: "me", region: regionAroundMe(input.me) };
  if (input.lastRegion) return { kind: "last", region: input.lastRegion };
  const b = input.fleet;
  if (b) {
    return {
      kind: "fleet",
      region: { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2, latDelta: b.maxLat - b.minLat, lonDelta: b.maxLon - b.minLon },
    };
  }
  return { kind: "none" };
}
