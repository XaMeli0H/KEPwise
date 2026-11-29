// Математика увеличения. x/y — сдвиг (px) после масштаба, начало отсчёта —
// левый верхний угол содержимого. Центрирование — дело интерфейса, не этого модуля.
export type Zoom = { scale: number; x: number; y: number };
export type Box = { width: number; height: number };

export const ZOOM_MIN = 1;
export const ZOOM_MAX = 4;
// Масштаб двойного касания
export const ZOOM_TAP = 2.5;
export const IDENTITY: Zoom = { scale: 1, x: 0, y: 0 };

// Если содержимое больше окна — край не заходит внутрь (без пустой полосы);
// если меньше — остаётся там, где был при масштабе 1 (0)
function clampAxis(offset: number, viewSize: number, contentSize: number, scale: number): number {
  const scaled = contentSize * scale;
  if (scaled <= viewSize) return 0;
  // `|| 0` убирает -0, чтобы сравнение с IDENTITY было точным
  return Math.min(0, Math.max(viewSize - scaled, offset)) || 0;
}

function clampZoom(z: Zoom, view: Box, content: Box): Zoom {
  return {
    scale: z.scale,
    x: clampAxis(z.x, view.width, content.width, z.scale),
    y: clampAxis(z.y, view.height, content.height, z.scale),
  };
}

// Общий путь для щипка и двойного касания: целевой масштаб задаётся числом,
// а не множителем, иначе при возврате к минимуму выйдет 1.0000000000000002
function zoomTo(
  z: Zoom,
  target: number,
  focal: { x: number; y: number },
  view: Box,
  content: Box,
): Zoom {
  const scale = Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, target));
  // Точка содержимого под пальцем должна остаться под ним
  const cx = (focal.x - z.x) / z.scale;
  const cy = (focal.y - z.y) / z.scale;
  return clampZoom({ scale, x: focal.x - cx * scale, y: focal.y - cy * scale }, view, content);
}

export function zoomBy(
  z: Zoom,
  factor: number,
  focal: { x: number; y: number },
  view: Box,
  content: Box,
): Zoom {
  return zoomTo(z, z.scale * factor, focal, view, content);
}

// Уменьшение идёт тем же расчётом, что и щипок, чтобы место на высокой странице не терялось
export function toggleZoom(
  z: Zoom,
  focal: { x: number; y: number },
  view: Box,
  content: Box,
): Zoom {
  return zoomTo(z, z.scale > ZOOM_MIN ? ZOOM_MIN : ZOOM_TAP, focal, view, content);
}

export function panBy(z: Zoom, dx: number, dy: number, view: Box, content: Box): Zoom {
  return clampZoom({ scale: z.scale, x: z.x + dx, y: z.y + dy }, view, content);
}
