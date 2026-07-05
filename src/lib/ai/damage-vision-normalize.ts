// Чистая нормализация ответа Vision-модели в предложения меток повреждений.
// Без I/O: валидация вида/зоны/типа, клэмп точки в viewBox вида, cap количества.

import { sketchForView } from '@/components/fleet/van-sketch/paths'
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
  point: SketchPoint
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
    const point: SketchPoint = {
      x: clamp(x, 0, width),
      y: clamp(y, 0, height),
    }

    const conf = Number(m.confidence)
    const confidence = Number.isFinite(conf) ? clamp(conf, 0, 1) : 0.5

    marks.push({ view, zoneId, labelKey, damageType, severity, point, confidence })
  }

  return { marks, noDamageVisible }
}
