// Госномер на схеме фургона (23.10, «как в жизни»): немецкая табличка — синяя полоса ЕС
// с кольцом звёзд и буквой D, код округа, место под печать и наклейку HU, буквы и цифры.
// Чистая геометрия без React: одна раскладка для интерактивной схемы и для SVG актов.

import type { SketchShape } from './paths'

export interface PlateLayout {
  /** Белое поле таблички (как в геометрии вида). */
  box: { x: number; y: number; w: number; h: number; rx: number }
  /** Синяя полоса ЕС. */
  strip: { x: number; y: number; w: number; h: number }
  /** Кольцо из 12 звёзд на полосе: центры и радиус точки. */
  stars: { points: { x: number; y: number }[]; r: number }
  /** Буква D под звёздами. */
  d: { x: number; y: number; fontSize: number }
  /** Текст: код округа слева, остальное справа, общий кегль (уже ужатый под поле). */
  text: { fontSize: number; y: number; district: { x: number; value: string }; rest: { x: number; value: string } | null }
  /** Печать и наклейка HU между кодом округа и буквами (две точки одна над другой). */
  seals: { x: number; y: number; r: number }[]
  /** Как номер читается целиком (для aria-label). */
  value: string
}

/** Так номер читается на настоящей табличке: «B-KEP 1001» → «B KEP 1001». */
export function platePresentation(plate: string): string {
  return plate.trim().replace(/-/g, ' ').replace(/\s+/g, ' ')
}

/** Ширина строки узким жирным шрифтом ≈ 0.55 кегля на знак (пробел — 0.3). */
function textWidth(s: string, fontSize: number): number {
  let w = 0
  for (const ch of s) w += ch === ' ' ? 0.3 : 0.55
  return w * fontSize
}

/** Раскладка номера в прямоугольнике таблички; null — не прямоугольник или пустой номер. */
export function plateLayout(shape: SketchShape, plate: string | null | undefined): PlateLayout | null {
  if (!plate || shape.kind !== 'rect') return null
  const value = platePresentation(plate)
  if (!value) return null
  const { x, y, w, h, rx } = shape

  // Полоса ЕС: на настоящей табличке 40 из 520 мм, здесь чуть шире — иначе звёзд не видно.
  const stripW = Math.round(h * 0.52 * 10) / 10
  const strip = { x, y, w: stripW, h }
  const ringR = stripW * 0.28
  const ringCx = x + stripW / 2
  const ringCy = y + h * 0.34
  const points = Array.from({ length: 12 }, (_, i) => {
    const a = (i / 12) * Math.PI * 2 - Math.PI / 2
    return { x: Math.round((ringCx + Math.cos(a) * ringR) * 100) / 100, y: Math.round((ringCy + Math.sin(a) * ringR) * 100) / 100 }
  })
  const stars = { points, r: Math.max(0.35, stripW * 0.055) }
  const d = { x: ringCx, y: y + h * 0.9, fontSize: Math.max(2.5, h * 0.3) }

  // Код округа — до первого пробела; между ним и буквами — печать и наклейка HU.
  const sp = value.indexOf(' ')
  const district = sp > 0 ? value.slice(0, sp) : value
  const rest = sp > 0 ? value.slice(sp + 1).trim() : ''
  const padX = h * 0.22
  const areaX = x + stripW + padX
  const areaW = w - stripW - padX * 2

  let fontSize = Math.round(h * 0.7 * 10) / 10
  const gapFor = (fs: number) => (rest ? fs * 0.75 : 0)
  const total = (fs: number) => textWidth(district, fs) + gapFor(fs) + (rest ? textWidth(rest, fs) : 0)
  if (total(fontSize) > areaW) fontSize = Math.round((fontSize * areaW) / total(fontSize) * 10) / 10
  const used = total(fontSize)
  const start = areaX + (areaW - used) / 2
  const districtEnd = start + textWidth(district, fontSize)
  const gap = gapFor(fontSize)
  const textY = y + h * 0.76
  const seals = rest
    ? [
        { x: districtEnd + gap / 2, y: y + h * 0.32, r: Math.max(0.6, h * 0.11) },
        { x: districtEnd + gap / 2, y: y + h * 0.66, r: Math.max(0.6, h * 0.11) },
      ]
    : []

  return {
    box: { x, y, w, h, rx },
    strip,
    stars,
    d,
    text: {
      fontSize,
      y: textY,
      district: { x: start, value: district },
      rest: rest ? { x: districtEnd + gap, value: rest } : null,
    },
    seals,
    value,
  }
}
