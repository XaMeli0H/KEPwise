// Чистая нормализация ответа Vision-модели в предложения меток повреждений.
// Без I/O: валидация вида/зоны/типа, клэмп точки в viewBox вида, cap количества.

import { sketchForView, type SketchShape } from '@/components/fleet/van-sketch/paths'
import { zoneLabelKey } from '@/lib/fleet/damage-marks'
import type {
  DamageSeverity,
  DamageType,
  SketchPoint,
  VehicleView,
} from '@/types/vehicle-inspection'

export interface AiMarkSuggestion {
  view: VehicleView
  zoneId: string
  labelKey: string
  damageType: DamageType
  severity: DamageSeverity | null
  /** 'stroke' — обводка области (модель дала габарит), 'point' — одиночная точка. */
  markKind: 'point' | 'stroke'
  points: SketchPoint[]
  confidence: number
}

export interface AiAnalysisResult {
  marks: AiMarkSuggestion[]
  noDamageVisible: boolean
}

/** Максимум предложений с одного фото — защита от галлюцинаций списком. */
export const MAX_AI_MARKS = 8

const VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']
const DAMAGE_TYPES: DamageType[] = [
  'scratch',
  'dent',
  'chip',
  'glass_crack',
  'rust',
  'other',
]
const SEVERITIES: DamageSeverity[] = ['light', 'medium', 'severe']

/** Ширина/высота viewBox вида (например "0 0 640 300" → {640, 300}). */
export function viewBoxSize(view: VehicleView): { width: number; height: number } {
  const parts = sketchForView(view).data.viewBox.split(/\s+/).map(Number)
  return { width: parts[2] || 640, height: parts[3] || 300 }
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value))
}

interface BBox {
  minX: number
  minY: number
  maxX: number
  maxY: number
}

// Габарит формы панели. Для path — приближение по всем координатам команд
// (у наших фигур команды абсолютные M/L/Q, этого достаточно).
function shapeBBox(shape: SketchShape): BBox | null {
  if (shape.kind === 'rect') {
    return { minX: shape.x, minY: shape.y, maxX: shape.x + shape.w, maxY: shape.y + shape.h }
  }
  if (shape.kind === 'circle') {
    return {
      minX: shape.cx - shape.r,
      minY: shape.cy - shape.r,
      maxX: shape.cx + shape.r,
      maxY: shape.cy + shape.r,
    }
  }
  const nums = shape.d.match(/-?\d+(?:\.\d+)?/g)?.map(Number) ?? []
  if (nums.length < 4) return null
  const xs: number[] = []
  const ys: number[] = []
  for (let i = 0; i + 1 < nums.length; i += 2) {
    xs.push(nums[i])
    ys.push(nums[i + 1])
  }
  return {
    minX: Math.min(...xs),
    minY: Math.min(...ys),
    maxX: Math.max(...xs),
    maxY: Math.max(...ys),
  }
}

/**
 * Габарит зоны в ОТОБРАЖАЕМЫХ координатах вида. Правая сторона рендерится
 * зеркалированием боковой геометрии, а метки живут в координатах экрана —
 * поэтому для 'right' bbox отражается по X относительно ширины viewBox.
 */
export function zoneBBox(view: VehicleView, zoneId: string): BBox | null {
  const { data, mirrored } = sketchForView(view)
  const panel = data.panels.find((p) => p.id === zoneId)
  if (!panel) return null
  const box = shapeBBox(panel.shape)
  if (!box) return null
  if (!mirrored) return box
  const { width } = viewBoxSize(view)
  return { minX: width - box.maxX, minY: box.minY, maxX: width - box.minX, maxY: box.maxY }
}

/** Точка внутри зоны: чужие/кривые координаты модели снапим в центр зоны. */
function snapToZone(point: SketchPoint, view: VehicleView, zoneId: string): SketchPoint {
  const box = zoneBBox(view, zoneId)
  if (!box) return point
  const inside =
    point.x >= box.minX && point.x <= box.maxX && point.y >= box.minY && point.y <= box.maxY
  if (inside) return point
  return { x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }
}

const ELLIPSE_POINTS = 16
const MIN_EXTENT = 8 // меньше — рисуем точку, овал будет неразличим

/**
 * Габарит повреждения от модели → овальная обводка (штрих «карандаша»).
 * Бокс пересекается с областью зоны; вырожденный размер → null (будет точка).
 */
function boxToStroke(
  raw: { x: number; y: number; w: number; h: number },
  view: VehicleView,
  zoneId: string,
): SketchPoint[] | null {
  const zone = zoneBBox(view, zoneId)
  if (!zone) return null
  const minX = Math.max(raw.x, zone.minX)
  const minY = Math.max(raw.y, zone.minY)
  const maxX = Math.min(raw.x + raw.w, zone.maxX)
  const maxY = Math.min(raw.y + raw.h, zone.maxY)
  if (maxX - minX < MIN_EXTENT && maxY - minY < MIN_EXTENT) return null
  const cx = (minX + maxX) / 2
  const cy = (minY + maxY) / 2
  const rx = Math.max((maxX - minX) / 2, MIN_EXTENT / 2)
  const ry = Math.max((maxY - minY) / 2, MIN_EXTENT / 2)
  const points: SketchPoint[] = []
  for (let i = 0; i <= ELLIPSE_POINTS; i++) {
    const a = (i / ELLIPSE_POINTS) * Math.PI * 2
    points.push({
      x: Math.round((cx + rx * Math.cos(a)) * 10) / 10,
      y: Math.round((cy + ry * Math.sin(a)) * 10) / 10,
    })
  }
  return points
}

export function normalizeAiMarks(raw: unknown): AiAnalysisResult {
  if (typeof raw !== 'object' || raw === null) {
    return { marks: [], noDamageVisible: false }
  }
  const obj = raw as Record<string, unknown>
  const noDamageVisible = obj.no_damage_visible === true

  if (!Array.isArray(obj.marks)) {
    return { marks: [], noDamageVisible }
  }

  const marks: AiMarkSuggestion[] = []
  for (const item of obj.marks) {
    if (marks.length >= MAX_AI_MARKS) break
    if (typeof item !== 'object' || item === null) continue
    const m = item as Record<string, unknown>

    const view = m.view as VehicleView
    if (!VIEWS.includes(view)) continue

    const zoneId = typeof m.zone_id === 'string' ? m.zone_id : ''
    const labelKey = zoneLabelKey(view, zoneId)
    if (!labelKey) continue // зона не из списка панелей — выбрасываем метку

    const damageType = DAMAGE_TYPES.includes(m.damage_type as DamageType)
      ? (m.damage_type as DamageType)
      : 'other'
    const severity = SEVERITIES.includes(m.severity as DamageSeverity)
      ? (m.severity as DamageSeverity)
      : null

    const rawPoint = m.point as { x?: unknown; y?: unknown } | undefined
    const x = Number(rawPoint?.x)
    const y = Number(rawPoint?.y)
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue
    const { width, height } = viewBoxSize(view)
    const point = snapToZone(
      { x: clamp(x, 0, width), y: clamp(y, 0, height) },
      view,
      zoneId,
    )

    // Габарит области (если модель его дала и он валиден) → обводка-овал
    const rawBox = m.box as { x?: unknown; y?: unknown; w?: unknown; h?: unknown } | undefined
    let stroke: SketchPoint[] | null = null
    if (
      rawBox &&
      [rawBox.x, rawBox.y, rawBox.w, rawBox.h].every((v) => Number.isFinite(Number(v)))
    ) {
      stroke = boxToStroke(
        {
          x: Number(rawBox.x),
          y: Number(rawBox.y),
          w: Math.max(0, Number(rawBox.w)),
          h: Math.max(0, Number(rawBox.h)),
        },
        view,
        zoneId,
      )
    }

    const conf = Number(m.confidence)
    const confidence = Number.isFinite(conf) ? clamp(conf, 0, 1) : 0.5

    marks.push({
      view,
      zoneId,
      labelKey,
      damageType,
      severity,
      markKind: stroke ? 'stroke' : 'point',
      points: stroke ?? [point],
      confidence,
    })
  }

  return { marks, noDamageVisible }
}
