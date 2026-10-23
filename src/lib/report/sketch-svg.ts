// Серверный рендер схемы фургона с метками в строку SVG — для файловых
// отчётов (HTML/печать). Светлая тема, цвета фиксированы. Геометрия — из
// van-sketch/paths.ts, зеркалирование вида «право» как в интерактиве:
// метки рисуются вне трансформа.

import { sketchForView, type SketchDecor, type SketchShape } from '@/components/fleet/van-sketch/paths'
import { plateLayout } from '@/components/fleet/van-sketch/plate'
import type { DamageMark, DamageType, VehicleView } from '@/types/vehicle-inspection'

const STROKE = '#3c4453'
const FAINT = '#9aa3b2'
const GLASS = '#eef2f7'
const TIER_WIDTH = { outline: 2.2, detail: 1.1, faint: 0.9 } as const

const TYPE_COLORS: Record<DamageType, string> = {
  scratch: '#e11d48',
  dent: '#d97706',
  chip: '#7c3aed',
  glass_crack: '#0284c7',
  rust: '#a16207',
  other: '#64748b',
}

export const reportTypeColor = (t: DamageType | null | undefined) =>
  t ? TYPE_COLORS[t] : '#64748b'

function shapeAttrs(shape: SketchShape): string {
  if (shape.kind === 'rect') {
    return `x="${shape.x}" y="${shape.y}" width="${shape.w}" height="${shape.h}" rx="${shape.rx}"`
  }
  if (shape.kind === 'circle') return `cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}"`
  return `d="${shape.d}"`
}

function shapeTag(shape: SketchShape): string {
  return shape.kind === 'path' ? 'path' : shape.kind
}

const escXml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;')

/** Табличка с настоящим госномером (23.10): полоса ЕС со звёздами и D, печати, номер. */
const PLATE_FONT = "'DIN Alternate', 'Roboto Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif"

function plateSvg(d: SketchDecor, plate: string | null | undefined): string | null {
  const l = d.plate ? plateLayout(d.shape, plate) : null
  if (!l) return null
  const stars = l.stars.points.map((p) => `<circle cx="${p.x}" cy="${p.y}" r="${l.stars.r}" fill="#ffcc00"/>`).join('')
  const seals = l.seals
    .map((c, k) => `<circle cx="${c.x}" cy="${c.y}" r="${c.r}" fill="${k === 0 ? '#2563eb' : '#16a34a'}" stroke="#ffffff" stroke-width="0.3"/>`)
    .join('')
  const txt = (x: number, value: string) =>
    `<text x="${x}" y="${l.text.y}" font-size="${l.text.fontSize}" fill="#111827" font-weight="700" letter-spacing="0.2" font-family="${PLATE_FONT}">${escXml(value)}</text>`
  return (
    `<rect x="${l.box.x}" y="${l.box.y}" width="${l.box.w}" height="${l.box.h}" rx="${l.box.rx}" fill="#ffffff" stroke="#111827" stroke-width="1"/>` +
    `<rect x="${l.strip.x}" y="${l.strip.y}" width="${l.strip.w}" height="${l.strip.h}" rx="${l.box.rx}" fill="#003399"/>` +
    `<rect x="${l.strip.x + l.strip.w - l.box.rx}" y="${l.strip.y}" width="${l.box.rx}" height="${l.strip.h}" fill="#003399"/>` +
    stars +
    `<text x="${l.d.x}" y="${l.d.y}" font-size="${l.d.fontSize}" text-anchor="middle" fill="#ffffff" font-weight="700" font-family="${PLATE_FONT}">D</text>` +
    txt(l.text.district.x, l.text.district.value) +
    (l.text.rest ? txt(l.text.rest.x, l.text.rest.value) : '') +
    seals
  )
}

function decorSvg(d: SketchDecor): string {
  const fill = d.solid ? STROKE : d.glass ? GLASS : 'none'
  const stroke = d.solid ? 'none' : d.tier === 'faint' ? FAINT : STROKE
  const width = d.solid ? 0 : (d.strokeWidth ?? TIER_WIDTH[d.tier])
  return `<${shapeTag(d.shape)} ${shapeAttrs(d.shape)} fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`
}

function pinSvg(x: number, y: number, num: number, color: string, r = 12, fs = 12): string {
  return (
    `<circle cx="${x}" cy="${y}" r="${r}" fill="${color}" stroke="#fff" stroke-width="2.5"/>` +
    `<text x="${x}" y="${y + 0.5}" text-anchor="middle" dominant-baseline="central" fill="#fff" font-size="${fs}" font-weight="700" font-family="Helvetica, Arial, sans-serif">${num}</text>`
  )
}

function markSvg(mark: DamageMark, num: number): string {
  const color = reportTypeColor(mark.damageType)
  const pts = mark.points ?? []
  if (mark.markKind === 'point' && pts.length === 1) return pinSvg(pts[0].x, pts[0].y, num, color)
  if (mark.markKind === 'line' && pts.length === 2) {
    const [a, b] = pts
    return (
      `<line x1="${a.x}" y1="${a.y}" x2="${b.x}" y2="${b.y}" stroke="${color}" stroke-width="3.5" stroke-linecap="round"/>` +
      pinSvg((a.x + b.x) / 2, (a.y + b.y) / 2, num, color)
    )
  }
  if (mark.markKind === 'stroke' && pts.length >= 2) {
    return (
      `<polyline points="${pts.map((p) => `${p.x},${p.y}`).join(' ')}" fill="none" stroke="${color}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/>` +
      pinSvg(pts[0].x, pts[0].y, num, color, 9, 10)
    )
  }
  return ''
}

/** SVG одного вида с метками (номера — глобальные, передаются с метками). */
export function renderSketchSvg(
  view: VehicleView,
  marks: { mark: DamageMark; num: number }[],
  /** Госномер машины — на табличках спереди и сзади (23.10); без него — пустой прямоугольник. */
  plate?: string | null,
): string {
  const { data, mirrored } = sketchForView(view)
  const [, , vbWidth] = data.viewBox.split(' ').map(Number)
  const decor = data.decor.map((d) => plateSvg(d, plate) ?? decorSvg(d)).join('')
  const body = mirrored
    ? `<g transform="translate(${vbWidth},0) scale(-1,1)">${decor}</g>`
    : `<g>${decor}</g>`
  const overlay = marks
    .filter((m) => m.mark.view === view)
    .map((m) => markSvg(m.mark, m.num))
    .join('')
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${data.viewBox}" style="width:100%;height:auto">${body}<g>${overlay}</g></svg>`
}
