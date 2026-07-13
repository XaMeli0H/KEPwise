// Чистая математика зума схемы повреждений: зум = показ под-прямоугольника
// базового viewBox. getScreenCTM() в SVG учитывает текущий viewBox, поэтому
// весь существующий пересчёт клик→координаты и рисование меток работают
// без изменений — меняется только атрибут viewBox.

export interface ViewBoxRect {
  x: number
  y: number
  w: number
  h: number
}

export const MAX_SKETCH_ZOOM = 3

/** Порог (px экрана): меньше — тап (поставить метку), больше — пан. */
export const PAN_TAP_THRESHOLD_PX = 8

const round1 = (v: number) => Math.round(v * 10) / 10
const clamp = (v: number, min: number, max: number) => Math.min(max, Math.max(min, v))

export function parseViewBox(vb: string): ViewBoxRect {
  const [x, y, w, h] = vb.split(' ').map(Number)
  return { x, y, w, h }
}

export function formatViewBox(r: ViewBoxRect): string {
  return `${r.x} ${r.y} ${r.w} ${r.h}`
}

/**
 * Под-прямоугольник base при увеличении scale с желаемым центром (cx, cy).
 * Никогда не выходит за границы base — у краёв центр смещается внутрь.
 */
export function computeZoomedViewBox(
  base: ViewBoxRect,
  scale: number,
  cx: number,
  cy: number,
): ViewBoxRect {
  const s = clamp(scale, 1, MAX_SKETCH_ZOOM)
  const w = base.w / s
  const h = base.h / s
  const x = clamp(cx - w / 2, base.x, base.x + base.w - w)
  const y = clamp(cy - h / 2, base.y, base.y + base.h - h)
  return { x: round1(x), y: round1(y), w: round1(w), h: round1(h) }
}
