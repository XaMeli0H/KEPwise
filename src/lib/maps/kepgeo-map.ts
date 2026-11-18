// Карта KEPgeo «как у почты» (спек 2026-10-16, § 5.2): приглушённая подложка в
// обеих темах и без чужих точек интереса — стоматологи, отели, фитнес диспетчеру
// не нужны. Только KEPgeo: карта места аварии берёт `baseMapOptions`/`applyTheme`
// как есть — там ориентиры помогают узнать место.
//
// Камера входа (решение владельца В1, 16.10): своя позиция известна — всегда
// открываемся на мне, район ~5 км, парк поверх не вписываем (он — кнопкой
// «Весь автопарк»). Позиции ещё нет — заглушка: последний регион этого человека
// в этой фирме (`last-region.ts`), иначе весь парк; нет и парка — вся Германия.
// Берлина «на всякий случай» больше нет.
//
// Спутник (17.11.2026, просьба владельца): вторая подложка по кнопке на карте — снимок с
// названиями улиц (`Hybrid`), тоже без чужих точек интереса. Выбор — `map-base.ts`.
import { baseMapOptions } from "./mapkit-client";
import type { Bounds, Region } from "./camera";
import type { MapBase } from "./map-base";

/** Размах «района» вокруг меня по широте: ~5 км (1° широты ≈ 111 км). */
export const ME_SPAN_DEG = 0.045;

/**
 * Фильтр «никаких точек интереса». В типах пакета он назван
 * `filterExcludingAllCategories`, а MapKit JS 5.x отдаёт его как
 * `excludingAllCategories`; по имени из типов приходит undefined, и карта
 * молча показывает всё (проверено на 5.81, 16.10). Берём настоящее имя,
 * запасные — имя из типов и явный список категорий.
 */
function excludeAllPoi(): mapkit.PointOfInterestFilter | undefined {
  const P = mapkit.PointOfInterestFilter as
    | (typeof mapkit.PointOfInterestFilter & { excludingAllCategories?: mapkit.PointOfInterestFilter })
    | undefined;
  if (!P) return undefined;
  const ready = P.excludingAllCategories ?? P.filterExcludingAllCategories;
  if (ready) return ready;
  // Последний запасной путь не должен ронять карту: нет списка категорий или
  // фильтр не собрался — карта с точками интереса лучше, чем без карты.
  const categories = mapkit.PointOfInterestCategory as unknown as Record<string, mapkit.PointOfInterestCategory> | undefined;
  if (!categories || typeof P.excluding !== "function") return undefined;
  try {
    return P.excluding(Object.values(categories));
  } catch {
    return undefined;
  }
}

/** Тип карты MapKit для подложки: приглушённая карта или снимок с названиями улиц. */
export function kepgeoMapType(base: MapBase): string {
  return base === "satellite" ? mapkit.Map.MapTypes.Hybrid : mapkit.Map.MapTypes.MutedStandard;
}

export function kepgeoMapOptions(dark: boolean, base: MapBase = "map"): mapkit.MapConstructorOptions {
  const poi = excludeAllPoi();
  return {
    ...baseMapOptions(dark),
    mapType: kepgeoMapType(base),
    ...(poi ? { pointOfInterestFilter: poi } : {}),
  };
}

/**
 * Тема KEPwise или подложка сменились — без пересоздания карты. Пишем только то, что
 * изменилось: MapKit на смену схемы и типа грузит плитки заново. Возвращает true, если
 * плитки будут другие, — карта прячет холст до их прихода (`tiles-settled.ts`).
 */
export function applyKepgeoTheme(m: mapkit.Map, dark: boolean, base: MapBase = "map"): boolean {
  const scheme = dark ? mapkit.Map.ColorSchemes.Dark : mapkit.Map.ColorSchemes.Light;
  const type = kepgeoMapType(base);
  let reloads = false;
  if (m.colorScheme !== scheme) {
    m.colorScheme = scheme;
    reloads = true;
  }
  if (m.mapType !== type) {
    m.mapType = type;
    reloads = true;
  }
  return reloads;
}

/** Регион «район вокруг меня»: ~5 км в поперечнике и по широте, и по долготе. */
export function regionAroundMe(me: { lat: number; lon: number }): Region {
  return { lat: me.lat, lon: me.lon, latDelta: ME_SPAN_DEG, lonDelta: ME_SPAN_DEG / Math.cos((me.lat * Math.PI) / 180) };
}

/**
 * Ни позиции, ни последнего региона, ни машин: вся Германия (рынок KEPwise), а
 * не мировая карта MapKit. Это не «выдуманный Берлин» — масштаб страны, не точки.
 */
export const GERMANY_REGION: Region = { lat: 51.16, lon: 10.45, latDelta: 8.2, lonDelta: 10.5 };

export type EntryCamera = { kind: "me" | "last" | "fleet" | "none"; region: Region };

/**
 * Куда смотрит карта при входе. Для `fleet` регион — границы парка, не уже
 * «района» (одна машина — не точка во весь экран); это первый кадр, точное
 * «уместить с отступами под шторку» делает карта.
 *
 * `geoDenied` — человек запретил геоданные: своей позиции не будет, и
 * последний регион перестаёт быть заглушкой «до позиции» — сразу весь парк
 * (спек § 5.2: «Нет геоданных → весь автопарк»).
 */
export function entryCamera(input: {
  me: { lat: number; lon: number } | null;
  lastRegion: Region | null;
  fleet: Bounds | null;
  geoDenied?: boolean;
}): EntryCamera {
  if (input.me) return { kind: "me", region: regionAroundMe(input.me) };
  if (input.lastRegion && !input.geoDenied) return { kind: "last", region: input.lastRegion };
  const b = input.fleet;
  if (b) {
    const c = { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2 };
    const min = regionAroundMe(c);
    return {
      kind: "fleet",
      region: { ...c, latDelta: Math.max(min.latDelta, b.maxLat - b.minLat), lonDelta: Math.max(min.lonDelta, b.maxLon - b.minLon) },
    };
  }
  return { kind: "none", region: GERMANY_REGION };
}
