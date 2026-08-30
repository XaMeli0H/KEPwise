// Чистая логика точечных меток повреждений: декимация штриха и валидация геометрии.
// Используется и клиентом (карандаш), и server action (проверка входа). Без I/O.

import { sketchForView } from '@/components/fleet/van-sketch/paths'
import type { DamageMark, DamageType, MarkKind, SketchPoint, VehicleView } from '@/types/vehicle-inspection'

const ALL_VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']
const ALL_VIEWS_SET = new Set<VehicleView>(ALL_VIEWS)
const ALL_MARK_KINDS = new Set<MarkKind>(['zone', 'point', 'line', 'stroke'])
const ALL_DAMAGE_TYPES = new Set<DamageType>(['scratch', 'dent', 'chip', 'glass_crack', 'rust', 'other'])

// zone_id → i18n-ключ панели (по каждому виду). Метка хранит label-снимок
// на языке автора (для истории/доказательства), а UI переводит панель
// на язык зрителя через этот словарь.
const ZONE_LABEL_KEYS: Record<string, string> = Object.fromEntries(
  ALL_VIEWS.flatMap((view) =>
    sketchForView(view).data.panels.map((p) => [`${view}:${p.id}`, p.labelKey]),
  ),
)

/** i18n-ключ панели по виду и zone_id; null для легаси-зон, которых больше нет. */
export function zoneLabelKey(view: VehicleView, zoneId: string): string | null {
  return ZONE_LABEL_KEYS[`${view}:${zoneId}`] ?? null
}

/** i18n-ключи типов повреждений (единые для UI и писем). */
export const DAMAGE_TYPE_LABEL_KEYS: Record<DamageType, string> = {
  scratch: 'damageTypeScratch',
  dent: 'damageTypeDent',
  chip: 'damageTypeChip',
  glass_crack: 'damageTypeGlassCrack',
  rust: 'damageTypeRust',
  other: 'damageTypeOther',
}

/** i18n-ключи видов схемы (единые для UI и писем). */
export const VIEW_LABEL_KEYS: Record<VehicleView, string> = {
  front: 'viewFront',
  rear: 'viewRear',
  left: 'viewLeft',
  right: 'viewRight',
  top: 'viewTop',
}

/** Максимум точек в одном штрихе (ограничивает размер jsonb). */
export const MAX_STROKE_POINTS = 200

/** Прореживание точек штриха: сосед ближе minDist отбрасывается, первая/последняя остаются. */
export function decimatePoints(points: SketchPoint[], minDist: number): SketchPoint[] {
  if (points.length <= 2) return points.slice(0, MAX_STROKE_POINTS)
  const result: SketchPoint[] = [points[0]]
  for (let i = 1; i < points.length - 1; i++) {
    const prev = result[result.length - 1]
    if (Math.hypot(points[i].x - prev.x, points[i].y - prev.y) >= minDist) {
      result.push(points[i])
      if (result.length >= MAX_STROKE_POINTS - 1) break
    }
  }
  result.push(points[points.length - 1])
  return result
}

function isFinitePoint(p: unknown): p is SketchPoint {
  return (
    typeof p === 'object' &&
    p !== null &&
    Number.isFinite((p as SketchPoint).x) &&
    Number.isFinite((p as SketchPoint).y)
  )
}

/** Соответствие числа точек виду метки (и валидность самих координат). */
export function isValidMarkGeometry(
  kind: MarkKind,
  points: SketchPoint[] | null | undefined,
): boolean {
  if (kind === 'zone') return points == null || points.length === 0
  if (!Array.isArray(points) || !points.every(isFinitePoint)) return false
  if (kind === 'point') return points.length === 1
  if (kind === 'line') return points.length === 2
  return points.length >= 2 && points.length <= MAX_STROKE_POINTS
}

/** Валидность метки, присланной клиентом (форма осмотра, мастер замены авто). */
export function isValidMark(d: DamageMark): boolean {
  return (
    ALL_VIEWS_SET.has(d.view) &&
    ALL_MARK_KINDS.has(d.markKind) &&
    (d.damageType == null || ALL_DAMAGE_TYPES.has(d.damageType)) &&
    isValidMarkGeometry(d.markKind, d.points ?? null) &&
    typeof d.zoneId === 'string' && d.zoneId.length > 0 && d.zoneId.length <= 64 &&
    typeof d.label === 'string' && d.label.length > 0 && d.label.length <= 200 &&
    (d.source == null || d.source === 'manual' || d.source === 'ai')
  )
}
