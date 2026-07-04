// Чистая логика точечных меток повреждений: декимация штриха и валидация геометрии.
// Используется и клиентом (карандаш), и server action (проверка входа). Без I/O.

import type { MarkKind, SketchPoint } from '@/types/vehicle-inspection'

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
