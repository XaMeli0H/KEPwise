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
  /**
   * Номерной знак (23.10): сюда рисуется настоящий госномер машины в немецком
   * оформлении — синяя полоса ЕС слева и номер. Есть только у видов спереди и сзади.
   */
  plate?: boolean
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
    // кузов: высокий, почти прямоугольный, умеренно скруглённые верхние углы
    {
      tier: 'outline',
      shape: path(
        'M 222 280 L 222 70 Q 222 42 250 42 L 390 42 Q 418 42 418 70 ' +
          'L 418 280 Q 418 286 410 286 L 230 286 Q 222 286 222 280 Z',
      ),
    },
    // шов колпака высокой крыши
    { tier: 'detail', shape: path('M 223 86 Q 320 78 417 86') },
    // лобовое стекло: большое, почти вертикальное
    {
      tier: 'detail',
      glass: true,
      shape: path(
        'M 244 94 L 396 94 Q 406 94 407 104 L 411 166 Q 412 174 403 174 L 237 174 ' +
          'Q 228 174 229 166 L 233 104 Q 234 94 244 94 Z',
      ),
    },
    // дворники в парковке
    { tier: 'detail', shape: path('M 252 170 Q 284 156 314 152 M 332 170 Q 364 156 394 152') },
    // капот: кромка снизу + боковые линии разъёма
    { tier: 'detail', shape: path('M 227 204 L 413 204') },
    { tier: 'faint', shape: path('M 232 178 Q 228 191 227 203 M 408 178 Q 412 191 413 203') },
    // фары: чёткие блоки с лампой и разделителем
    { tier: 'detail', shape: rect(228, 208, 48, 24, 6) },
    { tier: 'detail', shape: circle(248, 220, 6.5) },
    { tier: 'faint', shape: path('M 262 212 L 262 228') },
    { tier: 'detail', shape: rect(364, 208, 48, 24, 6) },
    { tier: 'detail', shape: circle(392, 220, 6.5) },
    { tier: 'faint', shape: path('M 378 212 L 378 228') },
    // решётка: рамка + ламели
    { tier: 'detail', shape: rect(284, 206, 72, 28, 6) },
    { tier: 'faint', shape: path('M 290 215 L 350 215 M 290 222 L 350 222') },
    // бампер: верхняя кромка
    { tier: 'detail', shape: path('M 222 240 L 418 240') },
    // номерной знак в пропорции настоящего (520×110) — госномер рисуется поверх (plate)
    { tier: 'detail', shape: rect(272, 245, 96, 20, 1.5), plate: true },
    // противотуманки
    { tier: 'detail', shape: rect(234, 252, 24, 12, 4) },
    { tier: 'detail', shape: rect(382, 252, 24, 12, 4) },
    // нижний воздухозаборник
    { tier: 'faint', shape: rect(276, 270, 88, 9, 4) },
    // зеркала: двойные ножки + корпус
    { tier: 'detail', shape: path('M 222 106 L 204 102 M 222 116 L 205 121') },
    { tier: 'detail', shape: rect(186, 92, 19, 40, 5) },
    { tier: 'detail', shape: path('M 418 106 L 436 102 M 418 116 L 435 121') },
    { tier: 'detail', shape: rect(435, 92, 19, 40, 5) },
    // колёса под кузовом
    { tier: 'detail', shape: path('M 234 286 L 234 301 Q 234 304 238 304 L 262 304 Q 266 304 266 301 L 266 286') },
    { tier: 'detail', shape: path('M 374 286 L 374 301 Q 374 304 378 304 L 402 304 Q 406 304 406 301 L 406 286') },
    // земля
    { tier: 'faint', shape: path('M 176 310 L 464 310') },
  ],
  panels: [
    {
      id: 'windshield',
      labelKey: 'zoneWindshield',
      shape: path(
        'M 244 94 L 396 94 Q 406 94 407 104 L 411 166 Q 412 174 403 174 L 237 174 ' +
          'Q 228 174 229 166 L 233 104 Q 234 94 244 94 Z',
      ),
    },
    { id: 'hood', labelKey: 'zoneHood', shape: path('M 229 176 L 411 176 L 413 206 L 227 206 Z') },
    { id: 'grille', labelKey: 'zoneGrille', shape: rect(284, 206, 72, 30, 6) },
    { id: 'headlight-left', labelKey: 'zoneHeadlightLeft', shape: rect(226, 206, 54, 30, 6) },
    { id: 'headlight-right', labelKey: 'zoneHeadlightRight', shape: rect(360, 206, 54, 30, 6) },
    {
      id: 'bumper-front',
      labelKey: 'zoneBumperFront',
      shape: path('M 222 236 L 418 236 L 418 280 Q 418 286 410 286 L 230 286 Q 222 286 222 280 Z'),
    },
    { id: 'mirror-left', labelKey: 'zoneMirrorLeft', shape: rect(182, 88, 27, 48, 6) },
    { id: 'mirror-right', labelKey: 'zoneMirrorRight', shape: rect(431, 88, 27, 48, 6) },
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
    // номер на левой двери в пропорции настоящего — госномер рисуется поверх (plate)
    { tier: 'detail', shape: rect(226, 206, 86, 18, 1.5), plate: true },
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
