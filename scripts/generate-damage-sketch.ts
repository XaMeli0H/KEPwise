// Генерирует public/damage-sketch.svg (чистый бланк осмотра, 5 видов)
// из единого источника правды src/components/fleet/van-sketch/paths.ts.
// Запуск: npx tsx scripts/generate-damage-sketch.ts
// PNG-версию после этого пересъёмкой SVG делает вызывающий (см. docs/spec).

import { writeFileSync } from 'node:fs'
import {
  sketchForView,
  type SketchDecor,
  type SketchShape,
  type SketchViewData,
} from '../src/components/fleet/van-sketch/paths'
import type { VehicleView } from '../src/types/vehicle-inspection'

const STROKE = '#3c4453'
const FAINT = '#9aa3b2'
const GLASS = '#eef2f7'

const TIER_WIDTH = { outline: 2.2, detail: 1.1, faint: 0.9 } as const

function shapeAttrs(shape: SketchShape): string {
  if (shape.kind === 'rect') {
    return `x="${shape.x}" y="${shape.y}" width="${shape.w}" height="${shape.h}" rx="${shape.rx}"`
  }
  if (shape.kind === 'circle') {
    return `cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}"`
  }
  return `d="${shape.d}"`
}

function shapeTag(shape: SketchShape): string {
  return shape.kind === 'path' ? 'path' : shape.kind
}

function decorToSvg(decor: SketchDecor): string {
  const tag = shapeTag(decor.shape)
  const attrs = shapeAttrs(decor.shape)
  if (decor.solid) return `<${tag} ${attrs} fill="${STROKE}" stroke="none"/>`
  const stroke = decor.tier === 'faint' ? FAINT : STROKE
  const width = decor.strokeWidth ?? TIER_WIDTH[decor.tier]
  const fill = decor.glass ? GLASS : 'none'
  return `<${tag} ${attrs} fill="${fill}" stroke="${stroke}" stroke-width="${width}" stroke-linejoin="round" stroke-linecap="round"/>`
}

function viewBody(data: SketchViewData): string {
  return data.decor.map(decorToSvg).join('\n    ')
}

function nestedView(view: VehicleView, x: number, y: number, width: number): string {
  const { data, mirrored } = sketchForView(view)
  const [, , vbW, vbH] = data.viewBox.split(' ').map(Number)
  const height = Math.round((vbH / vbW) * width)
  const body = viewBody(data)
  const inner = mirrored ? `<g transform="translate(${vbW},0) scale(-1,1)">\n    ${body}\n    </g>` : body
  return `<svg x="${x}" y="${y}" width="${width}" height="${height}" viewBox="${data.viewBox}">\n    ${inner}\n  </svg>`
}

const W = 1456
const H = 1280

const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
  <rect width="${W}" height="${H}" fill="#ffffff"/>
  ${nestedView('left', 184, 0, 1088)}
  ${nestedView('front', 16, 520, 460)}
  ${nestedView('top', 498, 528, 460)}
  ${nestedView('rear', 980, 520, 460)}
  ${nestedView('right', 184, 764, 1088)}
</svg>
`

writeFileSync('public/damage-sketch.svg', svg)
console.log('public/damage-sketch.svg regenerated from van-sketch/paths.ts')
