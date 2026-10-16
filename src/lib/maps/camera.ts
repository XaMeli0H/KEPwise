// Камера карты в терминах MapKit JS. У Apple нет «уровня масштаба» и «сдвига
// центра» — только регион (центр + размах в градусах). А логика КЕПгео вся
// написана в масштабах MapLibre («не дальше 15», «уместить с отступом под
// шторку»). Этот модуль переводит одно в другое, чтобы поведение карты после
// переезда на Apple (14.10) осталось тем же, что знали диспетчеры.
//
// Проекция — Web Mercator, но в пределах города (а мы не уходим дальше
// масштаба ~10) градус широты на экране почти линеен: считаем линейно.

/** Метров на пиксель на экваторе при масштабе 0 — у MapLibre (тайлы 512 px). */
const M_PER_PX_Z0 = 78271.517;
const M_PER_DEG = 111_320;
const RAD = Math.PI / 180;

export interface Box {
  w: number;
  h: number;
}

export interface Pad {
  top: number;
  right: number;
  bottom: number;
  left: number;
}

export interface Region {
  lat: number;
  lon: number;
  latDelta: number;
  lonDelta: number;
}

export interface Bounds {
  minLat: number;
  maxLat: number;
  minLon: number;
  maxLon: number;
}

export const NO_PAD: Pad = { top: 0, right: 0, bottom: 0, left: 0 };

function degPerPx(zoom: number, lat: number): { lat: number; lon: number } {
  const lonDeg = M_PER_PX_Z0 / 2 ** zoom / M_PER_DEG;
  return { lat: lonDeg * Math.cos(lat * RAD), lon: lonDeg };
}

/** Масштаб (в единицах MapLibre), которому соответствует регион в этом окне. */
export function zoomOf(r: Region, box: Box): number {
  const lonDegPerPx = r.lonDelta / Math.max(1, box.w);
  return Math.log2(M_PER_PX_Z0 / M_PER_DEG / lonDegPerPx);
}

/**
 * Регион всего окна карты, при котором точка `c` стоит в центре ВИДИМОЙ части
 * (окно минус отступы: сверху пилюля, снизу шторка) при масштабе `zoom`.
 */
export function regionAt(c: { lat: number; lon: number }, zoom: number, box: Box, pad: Pad = NO_PAD): Region {
  const d = degPerPx(zoom, c.lat);
  return {
    // Видимый центр ниже центра окна на (top − bottom)/2 px — центр окна выше точки.
    lat: c.lat + ((pad.top - pad.bottom) / 2) * d.lat,
    lon: c.lon - ((pad.left - pad.right) / 2) * d.lon,
    latDelta: box.h * d.lat,
    lonDelta: box.w * d.lon,
  };
}

/** Регион, в видимой части которого умещается прямоугольник; ближе `maxZoom` не подъезжаем. */
export function regionFit(b: Bounds, box: Box, pad: Pad, maxZoom: number): Region {
  const c = { lat: (b.minLat + b.maxLat) / 2, lon: (b.minLon + b.maxLon) / 2 };
  const visW = Math.max(1, box.w - pad.left - pad.right);
  const visH = Math.max(1, box.h - pad.top - pad.bottom);
  const lonPerPx = Math.max((b.maxLon - b.minLon) / visW, (b.maxLat - b.minLat) / Math.cos(c.lat * RAD) / visH);
  const zoom = lonPerPx > 0 ? Math.min(maxZoom, Math.log2(M_PER_PX_Z0 / M_PER_DEG / lonPerPx)) : maxZoom;
  return regionAt(c, zoom, box, pad);
}

/** Границы набора точек; null — точек нет. */
export function boundsOf(points: readonly { lat: number; lon: number }[]): Bounds | null {
  if (points.length === 0) return null;
  const b: Bounds = { minLat: Infinity, maxLat: -Infinity, minLon: Infinity, maxLon: -Infinity };
  for (const p of points) {
    b.minLat = Math.min(b.minLat, p.lat);
    b.maxLat = Math.max(b.maxLat, p.lat);
    b.minLon = Math.min(b.minLon, p.lon);
    b.maxLon = Math.max(b.maxLon, p.lon);
  }
  return b;
}

/** Точка внутри региона. */
export function regionContains(r: Region, p: { lat: number; lon: number }): boolean {
  return Math.abs(p.lat - r.lat) <= r.latDelta / 2 && Math.abs(p.lon - r.lon) <= r.lonDelta / 2;
}

/**
 * Отступ под шторку: видимая часть карты — над ней. Шторка почти во весь
 * экран — отступ не больше 70 % высоты, иначе видимой части не остаётся.
 */
export function sheetInset(boxH: number, bottomInset: number): number {
  return Math.max(0, Math.min(Math.round(bottomInset), Math.round(boxH * 0.7)));
}

/**
 * Во сколько раз изменить размах по широте, чтобы масштаб (градусов на
 * пиксель) остался прежним, когда видимая часть карты над шторкой стала
 * `visibleNow` px вместо `visibleBefore`. Обе высоты — видимые (высота карты
 * минус отступ шторки), и `visibleBefore` — та, для которой посчитан текущий
 * размах. Прежде вместо неё брали «новую высоту минус старый отступ»: после
 * поворота экрана старый отступ больше новой высоты, знаменатель падал до 1 px
 * и масштаб «взрывался» (спайк 16.10: размах 0.227 → 9.32 → 22.9).
 */
export function paddedSpanScale(visibleNow: number, visibleBefore: number): number {
  return Math.max(1, visibleNow) / Math.max(1, visibleBefore);
}
