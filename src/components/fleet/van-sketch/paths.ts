// Единый источник правды для схемы фургона (Sprinter/Crafter-класс).
// Из этих данных рендерится и интерактивный инспектор повреждений, и
// статичный бланк public/damage-sketch.svg (scripts/generate-damage-sketch.ts).
//
// Каждый вид: decor — некликабельные линии кузова (контур, стыки, колёса),
// panels — кликабельные панели кузова, форма панели = форма детали.
// Вид "right" не хранится: это зеркальное отражение "left" (scale(-1,1)).

import type { VehicleView } from '@/types/vehicle-inspection'

export type SketchShape =
  | { kind: 'path'; d: string }
  | { kind: 'rect'; x: number; y: number; w: number; h: number; rx: number }
  | { kind: 'circle'; cx: number; cy: number; r: number }

export interface SketchDecor {
  shape: SketchShape
  /** outline — контур кузова, detail — детали, faint — лёгкие линии */
  tier: 'outline' | 'detail' | 'faint'
  /** заливка стеклом (лобовое, окно двери) */
  glass?: boolean
  /** сплошная тёмная заливка (ручки) */
  solid?: boolean
  /** переопределение толщины линии (шина колеса) */
  strokeWidth?: number
}

export interface SketchPanel {
  id: string
  labelKey: string
  shape: SketchShape
}

export interface SketchViewData {
  viewBox: string
  decor: SketchDecor[]
  panels: SketchPanel[]
}

/** Базовый (нехранимый right) ключ вида. */
export type SketchViewKey = Exclude<VehicleView, 'right'>

const path = (d: string): SketchShape => ({ kind: 'path', d })
const rect = (x: number, y: number, w: number, h: number, rx: number): SketchShape => ({
  kind: 'rect', x, y, w, h, rx,
})
const circle = (cx: number, cy: number, r: number): SketchShape => ({ kind: 'circle', cx, cy, r })

// ---------------------------------------------------------------------------
// Боковой вид. Сдвижная дверь у фургона только СПРАВА (по ходу движения);
// левая сторона — сплошная боковина. Правый вид = зеркало этой геометрии
// с дверью, левый — вариант без двери.
// ---------------------------------------------------------------------------

function makeSide(withSlidingDoor: boolean): SketchViewData {
  const slidingDecor: SketchDecor[] = withSlidingDoor
    ? [
        // сдвижная дверь: задняя кромка, верхний стык, рельса, ручка
        { tier: 'detail' as const, shape: path('M 396 68 L 396 246') },
        { tier: 'detail' as const, shape: path('M 262 68 L 396 68') },
        { tier: 'detail' as const, shape: rect(400, 150, 164, 8, 4) },
        { tier: 'detail' as const, solid: true, shape: rect(270, 156, 17, 5, 2.5) },
      ]
    : []

  const bodyPanels: SketchPanel[] = withSlidingDoor
    ? [
        {
          id: 'door-sliding',
          labelKey: 'zoneDoorSliding',
          shape: path('M 262 68 L 396 68 L 396 246 L 262 246 Z'),
        },
        {
          id: 'panel-rear',
          labelKey: 'zonePanelRear',
          shape: path(
            'M 396 68 L 590 64 L 596 240 Q 596 250 586 251 L 560 253 L 522 253 ' +
              'A 42 42 0 1 0 442 253 L 396 246 Z',
          ),
        },
      ]
    : [
        {
          id: 'panel-rear',
          labelKey: 'zonePanelRear',
          shape: path(
            'M 262 68 L 590 64 L 596 240 Q 596 250 586 251 L 560 253 L 522 253 ' +
              'A 42 42 0 1 0 442 253 L 262 246 Z',
          ),
        },
      ]

  return {
    viewBox: '0 0 640 300',
    decor: [
    // силуэт
    {
      tier: 'outline',
      shape: path(
        'M 39 240 L 38 204 Q 38 198 42 196 L 44 162 Q 45 152 58 149 L 118 144 ' +
          'Q 130 142 136 132 L 196 60 Q 200 54 210 50 Q 224 37 244 36 L 566 36 ' +
          'Q 590 36 594 58 L 596 240 Q 596 250 586 251 L 560 253 L 522 253 ' +
          'A 42 42 0 1 0 442 253 L 180 253 A 42 42 0 1 0 98 253 L 60 253 Q 40 252 39 240 Z',
      ),
    },
    // земля
    { tier: 'faint', shape: path('M 46 277 L 598 277') },
    // лобовое стекло вдоль A-стойки
    {
      tier: 'detail',
      glass: true,
      shape: path('M 138 136 L 198 62 Q 202 57 209 53 L 215 59 L 152 136 Q 146 140 138 136 Z'),
    },
    // шов крыши
    { tier: 'detail', shape: path('M 226 64 L 590 64') },
    // передняя дверь: кромка вдоль A-стойки, низ срезан аркой
    { tier: 'detail', shape: path('M 152 140 L 152 198 L 188 246') },
    { tier: 'detail', shape: path('M 262 68 L 262 246') },
    { tier: 'detail', shape: path('M 220 62 L 226 68 L 262 68') },
    // окно передней двери
    {
      tier: 'detail',
      glass: true,
      shape: path('M 238 74 Q 254 72 254 84 L 254 128 Q 254 138 244 138 L 170 138 Q 162 138 168 130 Z'),
    },
    // ручка передней двери
    { tier: 'detail', solid: true, shape: rect(234, 156, 17, 5, 2.5) },
    ...slidingDecor,
    // рёбра кузова
    { tier: 'faint', shape: path('M 156 196 L 594 196') },
    { tier: 'faint', shape: path('M 190 246 L 560 246') },
    // фара (клином уходит на крыло)
    { tier: 'detail', shape: path('M 58 152 L 96 147 Q 103 151 97 161 L 63 167 Q 55 161 58 152 Z') },
    // кромка переднего бампера
    { tier: 'detail', shape: path('M 38 204 L 64 202') },
    // задний бампер
    { tier: 'detail', shape: path('M 574 234 L 596 234 M 574 234 L 574 252') },
    // зеркало
    { tier: 'detail', shape: path('M 164 100 L 136 90') },
    { tier: 'detail', shape: rect(118, 78, 17, 30, 5) },
    // колёса
    { tier: 'detail', strokeWidth: 4.5, shape: circle(139, 242, 31) },
    { tier: 'detail', shape: circle(139, 242, 18) },
    { tier: 'detail', shape: circle(139, 242, 4) },
    { tier: 'detail', strokeWidth: 4.5, shape: circle(482, 242, 31) },
    { tier: 'detail', shape: circle(482, 242, 18) },
    { tier: 'detail', shape: circle(482, 242, 4) },
  ],
  panels: [
    {
      id: 'fender-front',
      labelKey: 'zoneFenderFront',
      shape: path(
        'M 38 204 Q 38 198 42 196 L 44 162 Q 45 152 58 149 L 118 144 Q 130 142 136 132 ' +
          'L 152 140 L 152 198 L 188 246 L 189 250 L 180 253 A 42 42 0 1 0 98 253 ' +
          'L 60 253 Q 40 252 39 240 Z',
      ),
    },
    {
      id: 'door-front',
      labelKey: 'zoneDoorFront',
      shape: path('M 220 62 Q 244 62 262 68 L 262 246 L 190 246 L 188 244 L 152 198 L 152 140 Z'),
    },
    {
      id: 'windshield-side',
      labelKey: 'zoneWindshieldSide',
      shape: path('M 138 136 L 198 62 Q 202 57 209 53 L 215 59 L 152 136 Q 146 140 138 136 Z'),
    },
    ...bodyPanels,
    {
      id: 'sill',
      labelKey: 'zoneSill',
      shape: path('M 190 246 L 438 246 L 438 253 L 190 253 Z'),
    },
    { id: 'wheel-front', labelKey: 'zoneWheelFront', shape: circle(139, 242, 33) },
    { id: 'wheel-rear', labelKey: 'zoneWheelRear', shape: circle(482, 242, 33) },
    { id: 'mirror', labelKey: 'zoneMirror', shape: rect(112, 72, 30, 44, 6) },
  ],
  }
}

const SIDE_LEFT = makeSide(false)
const SIDE_RIGHT = makeSide(true)

// ---------------------------------------------------------------------------
// Вид спереди
// ---------------------------------------------------------------------------

const FRONT: SketchViewData = {
  viewBox: '0 0 640 320',
  decor: [
    {
      tier: 'outline',
      shape: path(
        'M 196 262 L 196 74 Q 196 44 232 44 L 408 44 Q 444 44 444 74 L 444 262 ' +
          'Q 444 268 436 268 L 204 268 Q 196 268 196 262 Z',
      ),
    },
    // кант высокой крыши
    { tier: 'detail', shape: path('M 200 72 Q 220 66 320 66 Q 420 66 440 72') },
    // лобовое стекло
    {
      tier: 'detail',
      glass: true,
      shape: path(
        'M 224 82 L 416 82 Q 424 82 425 90 L 431 148 Q 432 156 424 156 L 216 156 ' +
          'Q 208 156 209 148 L 215 90 Q 216 82 224 82 Z',
      ),
    },
    // дворники в парковке
    { tier: 'detail', shape: path('M 236 151 Q 262 140 288 136 M 316 151 Q 342 140 368 136') },
    // линия капота
    { tier: 'detail', shape: path('M 209 166 Q 320 172 431 166') },
    // фары
    { tier: 'detail', shape: path('M 200 184 L 250 180 Q 258 186 252 198 L 206 202 Q 198 196 200 184 Z') },
    { tier: 'detail', shape: path('M 440 184 L 390 180 Q 382 186 388 198 L 434 202 Q 442 196 440 184 Z') },
    // решётка
    { tier: 'detail', shape: rect(266, 180, 108, 26, 8) },
    { tier: 'faint', shape: path('M 270 189 L 370 189 M 270 197 L 370 197') },
    // бампер: кромка, воздухозаборник, противотуманки, номер
    { tier: 'detail', shape: path('M 196 216 L 444 216') },
    { tier: 'detail', shape: rect(274, 230, 92, 20, 5) },
    { tier: 'detail', shape: rect(214, 232, 26, 12, 4) },
    { tier: 'detail', shape: rect(400, 232, 26, 12, 4) },
    { tier: 'detail', shape: rect(292, 253, 56, 12, 2) },
    // зеркала
    { tier: 'detail', shape: path('M 196 112 L 178 111 M 444 112 L 462 111') },
    { tier: 'detail', shape: rect(158, 92, 20, 42, 6) },
    { tier: 'detail', shape: rect(462, 92, 20, 42, 6) },
    // колёса под кузовом
    { tier: 'detail', shape: path('M 208 268 L 208 282 Q 208 285 212 285 L 238 285 Q 242 285 242 282 L 242 268') },
    { tier: 'detail', shape: path('M 398 268 L 398 282 Q 398 285 402 285 L 428 285 Q 432 285 432 282 L 432 268') },
    { tier: 'faint', shape: path('M 150 290 L 490 290') },
  ],
  panels: [
    {
      id: 'windshield',
      labelKey: 'zoneWindshield',
      shape: path(
        'M 224 82 L 416 82 Q 424 82 425 90 L 431 148 Q 432 156 424 156 L 216 156 ' +
          'Q 208 156 209 148 L 215 90 Q 216 82 224 82 Z',
      ),
    },
    {
      id: 'hood',
      labelKey: 'zoneHood',
      shape: path('M 208 158 L 432 158 L 433 180 L 207 180 Z'),
    },
    { id: 'grille', labelKey: 'zoneGrille', shape: rect(266, 180, 108, 26, 8) },
    {
      id: 'headlight-left',
      labelKey: 'zoneHeadlightLeft',
      shape: path('M 200 184 L 250 180 Q 258 186 252 198 L 206 202 Q 198 196 200 184 Z'),
    },
    {
      id: 'headlight-right',
      labelKey: 'zoneHeadlightRight',
      shape: path('M 440 184 L 390 180 Q 382 186 388 198 L 434 202 Q 442 196 440 184 Z'),
    },
    {
      id: 'bumper-front',
      labelKey: 'zoneBumperFront',
      shape: path('M 196 216 L 444 216 L 444 262 Q 444 268 436 268 L 204 268 Q 196 268 196 262 Z'),
    },
    { id: 'mirror-left', labelKey: 'zoneMirrorLeft', shape: rect(154, 88, 28, 50, 6) },
    { id: 'mirror-right', labelKey: 'zoneMirrorRight', shape: rect(458, 88, 28, 50, 6) },
  ],
}

// ---------------------------------------------------------------------------
// Вид сзади
// ---------------------------------------------------------------------------

const REAR: SketchViewData = {
  viewBox: '0 0 640 320',
  decor: [
    {
      tier: 'outline',
      shape: path(
        'M 196 258 L 196 62 Q 196 44 214 44 L 426 44 Q 444 44 444 62 L 444 258 ' +
          'Q 444 264 436 264 L 204 264 Q 196 264 196 258 Z',
      ),
    },
    // шов крыши
    { tier: 'detail', shape: path('M 196 66 L 444 66') },
    // распашные двери: центральный стык + кромки
    { tier: 'detail', shape: path('M 318 66 L 318 246 M 322 66 L 322 246') },
    { tier: 'detail', shape: path('M 204 66 L 204 246 M 436 66 L 436 246') },
    { tier: 'detail', shape: path('M 204 246 L 436 246') },
    // ручки-скобы у стыка
    { tier: 'detail', solid: true, shape: rect(306, 150, 5, 26, 2.5) },
    { tier: 'detail', solid: true, shape: rect(329, 150, 5, 26, 2.5) },
    // петли
    { tier: 'detail', shape: rect(198, 92, 7, 14, 2) },
    { tier: 'detail', shape: rect(198, 196, 7, 14, 2) },
    { tier: 'detail', shape: rect(435, 92, 7, 14, 2) },
    { tier: 'detail', shape: rect(435, 196, 7, 14, 2) },
    // фонари
    { tier: 'detail', shape: rect(207, 150, 14, 52, 4) },
    { tier: 'detail', shape: rect(419, 150, 14, 52, 4) },
    // номер на левой двери
    { tier: 'detail', shape: rect(264, 210, 52, 14, 2) },
    // бампер со ступенькой
    { tier: 'detail', shape: path('M 196 250 L 204 250 M 436 250 L 444 250') },
    { tier: 'detail', shape: path('M 260 264 L 260 256 M 380 264 L 380 256') },
    // колёса
    { tier: 'detail', shape: path('M 208 264 L 208 280 Q 208 283 212 283 L 238 283 Q 242 283 242 280 L 242 264') },
    { tier: 'detail', shape: path('M 398 264 L 398 280 Q 398 283 402 283 L 428 283 Q 432 283 432 280 L 432 264') },
    { tier: 'faint', shape: path('M 150 288 L 490 288') },
  ],
  panels: [
    {
      id: 'door-rear-left',
      labelKey: 'zoneDoorRearLeft',
      shape: path('M 204 66 L 318 66 L 318 246 L 204 246 Z'),
    },
    {
      id: 'door-rear-right',
      labelKey: 'zoneDoorRearRight',
      shape: path('M 322 66 L 436 66 L 436 246 L 322 246 Z'),
    },
    { id: 'taillight-left', labelKey: 'zoneTaillightLeft', shape: rect(207, 150, 14, 52, 4) },
    { id: 'taillight-right', labelKey: 'zoneTaillightRight', shape: rect(419, 150, 14, 52, 4) },
    {
      id: 'bumper-rear',
      labelKey: 'zoneBumperRear',
      shape: path('M 196 246 L 444 246 L 444 258 Q 444 264 436 264 L 204 264 Q 196 264 196 258 Z'),
    },
  ],
}

// ---------------------------------------------------------------------------
// Вид сверху (нос слева)
// ---------------------------------------------------------------------------

const TOP: SketchViewData = {
  viewBox: '0 0 640 300',
  decor: [
    {
      tier: 'outline',
      shape: path(
        'M 96 56 L 560 56 Q 596 56 596 78 L 596 222 Q 596 244 560 244 L 96 244 ' +
          'Q 44 244 42 196 L 42 104 Q 44 56 96 56 Z',
      ),
    },
    // лобовое стекло: две дуги поперёк носа
    { tier: 'detail', shape: path('M 118 60 Q 138 150 118 240') },
    { tier: 'detail', shape: path('M 152 58 Q 172 150 152 242') },
    // стык капота у самого носа
    { tier: 'faint', shape: path('M 74 66 Q 90 150 74 234') },
    // шов высокой крыши
    { tier: 'detail', shape: path('M 190 62 L 574 62 Q 590 62 590 80 L 590 220 Q 590 238 574 238 L 190 238') },
    // продольные рёбра крыши
    { tier: 'faint', shape: path('M 210 106 L 560 106 M 210 136 L 560 136 M 210 164 L 560 164 M 210 194 L 560 194') },
    // люк/вентиляция ближе к корме
    { tier: 'detail', shape: rect(478, 128, 44, 44, 8) },
    // антенна
    { tier: 'detail', shape: circle(176, 150, 3) },
    // зеркала
    { tier: 'detail', shape: rect(130, 28, 32, 13, 5) },
    { tier: 'detail', shape: path('M 148 41 L 152 56') },
    { tier: 'detail', shape: rect(130, 259, 32, 13, 5) },
    { tier: 'detail', shape: path('M 148 259 L 152 244') },
  ],
  panels: [
    {
      id: 'roof-front',
      labelKey: 'zoneRoofFront',
      shape: path('M 152 58 Q 172 150 152 242 L 300 242 L 300 58 Z'),
    },
    {
      id: 'roof-middle',
      labelKey: 'zoneRoofMiddle',
      shape: path('M 300 58 L 450 58 L 450 242 L 300 242 Z'),
    },
    {
      id: 'roof-rear',
      labelKey: 'zoneRoofRear',
      shape: path('M 450 58 L 560 56 Q 596 56 596 78 L 596 222 Q 596 244 560 244 L 450 242 Z'),
    },
    { id: 'roof-vent', labelKey: 'zoneRoofVent', shape: rect(478, 128, 44, 44, 8) },
  ],
}

export const VAN_SKETCH: Record<SketchViewKey, SketchViewData> = {
  left: SIDE_LEFT,
  front: FRONT,
  rear: REAR,
  top: TOP,
}

/**
 * Данные для вида. Правая сторона — зеркало боковой геометрии,
 * но СО сдвижной дверью (у фургона она только справа); левая — без неё.
 */
export function sketchForView(view: VehicleView): { data: SketchViewData; mirrored: boolean } {
  if (view === 'right') return { data: SIDE_RIGHT, mirrored: true }
  return { data: VAN_SKETCH[view], mirrored: false }
}
