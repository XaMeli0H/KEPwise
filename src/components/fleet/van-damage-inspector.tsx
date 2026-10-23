'use client'

// Редактор точечных меток повреждений на схеме фургона (5 сторон).
// Управляемый компонент: marks + onChange, сохранением занимается мастер
// (inspection-wizard). readonly-режим используется хабом для показа
// открытых повреждений. Рисунок и хит-зоны — из van-sketch/paths.ts.
// Координаты меток — в системе viewBox отображаемого вида; слой меток
// рисуется вне зеркалирующего трансформа (вид «право»), пересчёт не нужен.

import {
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { AppIcon } from '@/components/ui/app-icon'
import type {
  VehicleView,
  DamageMark,
  DamageType,
  SketchPoint,
} from '@/types/vehicle-inspection'
import { decimatePoints, DAMAGE_TYPE_LABEL_KEYS, VIEW_LABEL_KEYS, zoneLabelKey } from '@/lib/fleet/damage-marks'
import { useI18n } from '@/lib/i18n/context'
import { sketchForView, type SketchShape } from '@/components/fleet/van-sketch/paths'
import { plateLayout, type PlateLayout } from '@/components/fleet/van-sketch/plate'
import {
  computeZoomedViewBox,
  formatViewBox,
  parseViewBox,
  MAX_SKETCH_ZOOM,
  PAN_TAP_THRESHOLD_PX,
} from '@/lib/fleet/sketch-zoom'

const ALL_VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']

/** Короткие подписи ленты видов — «Левая сторона» в миниатюру не влезает. */
const VIEW_SHORT_KEYS: Record<VehicleView, string> = {
  front: 'vanViewShortFront',
  rear: 'vanViewShortRear',
  left: 'vanViewShortLeft',
  right: 'vanViewShortRight',
  top: 'vanViewShortTop',
}

/** Рамка миниатюры — вид, обрезанный по машине (поля схемы в 40 px не нужны). */
const THUMB_VIEWBOX: Record<VehicleView, string> = {
  front: '168 34 304 284',
  rear: '142 36 356 260',
  left: '28 28 584 260',
  right: '28 28 584 260',
  top: '34 20 570 260',
}
/** Ширина миниатюры в ленте — по форме вида, но не уже 1.4 высоты (подпись). */
const THUMB_FLEX: Record<VehicleView, number> = Object.fromEntries(
  ALL_VIEWS.map((v) => {
    const [, , w, h] = THUMB_VIEWBOX[v].split(' ').map(Number)
    return [v, Math.max(w / h, 1.4)]
  }),
) as Record<VehicleView, number>

export const DAMAGE_TYPE_COLORS: Record<DamageType, string> = {
  scratch: '#e11d48',
  dent: '#d97706',
  chip: '#7c3aed',
  glass_crack: '#0284c7',
  rust: '#a16207',
  other: '#64748b',
}

const TOOLS: { id: 'point' | 'line' | 'stroke'; labelKey: string; icon: ReactNode }[] = [
  { id: 'point', labelKey: 'damageToolPoint', icon: <AppIcon name="target" className="inline size-4 -translate-y-px" /> },
  { id: 'line', labelKey: 'damageToolLine', icon: '〰' },
  { id: 'stroke', labelKey: 'damageToolDraw', icon: <AppIcon name="pencil" className="inline size-4 -translate-y-px" /> },
]

/** Минимальная дистанция между точками штриха (координаты viewBox). */
const STROKE_MIN_DIST = 3

export const typeColor = (id: DamageType | null | undefined) =>
  id ? DAMAGE_TYPE_COLORS[id] : '#64748b'

interface PendingLineStart extends SketchPoint {
  view: VehicleView
  zoneId: string
  label: string
}

interface DamageMarksEditorProps {
  marks: DamageMark[]
  onChange?: (marks: DamageMark[]) => void
  readonly?: boolean
  /** Показывать список меток под схемой (по умолчанию да). */
  withList?: boolean
  /**
   * Уже зафиксированные (открытые) повреждения: рисуются серыми и
   * некликабельными — их закрывает только «Кузовной ремонт». Нумерация
   * новых меток продолжается после них.
   */
  existingMarks?: DamageMark[]
  /** Непринятые предложения ИИ: пунктирный «призрак» с подписью «ИИ». */
  previewMarks?: DamageMark[]
  /**
   * Режим «указать точно» (правка предложения ИИ): клик по схеме не добавляет
   * метку, а передаёт позицию наружу (view, zoneId, labelKey, точка).
   */
  onPickPoint?: ((view: VehicleView, zoneId: string, labelKey: string, point: SketchPoint) => void) | null
  onAddPhoto?: (index: number, file: File) => void
  photoPreviews?: Record<number, string>
  photoStatuses?: Record<number, PhotoStatus>
  /** Госномер машины — рисуется на табличках спереди и сзади «как в жизни» (23.10). */
  plateNumber?: string | null
}

/** Статус загрузки фото метки — для наглядной индикации в списке. */
export type PhotoStatus = 'uploading' | 'done' | 'error'

export function DamageMarksEditor({
  marks,
  onChange,
  readonly = false,
  withList = true,
  existingMarks = [],
  previewMarks = [],
  onPickPoint = null,
  onAddPhoto,
  photoPreviews,
  photoStatuses,
  plateNumber = null,
}: DamageMarksEditorProps) {
  const { t } = useI18n()
  const [activeView, setActiveView] = useState<VehicleView>('front')
  const [activeType, setActiveType] = useState<DamageType>('scratch')
  const [tool, setTool] = useState<'point' | 'line' | 'stroke'>('point')
  const [pendingLineStart, setPendingLineStart] = useState<PendingLineStart | null>(null)
  const [draftStroke, setDraftStroke] = useState<SketchPoint[] | null>(null)
  const draftZoneRef = useRef<{ zoneId: string; label: string } | null>(null)

  function selectView(view: VehicleView) {
    setActiveView(view)
    setPendingLineStart(null)
  }

  function selectTool(next: 'point' | 'line' | 'stroke') {
    setTool(next)
    setPendingLineStart(null)
  }

  const addMark = (mark: DamageMark) => onChange?.([...marks, mark])
  const removeMark = (index: number) => onChange?.(marks.filter((_, i) => i !== index))

  const countFor = (view: VehicleView) => marks.filter((m) => m.view === view).length

  return (
    <div className="w-full">
      {/* Лента видов вместо вкладок (владелец 30.09, вариант E): тот же рисунок
          маленькими копиями, на каждой — точки отметок. Одна строка при любой
          длине подписей, и видно, где уже отмечено, не только цифрой. */}
      <div role="tablist" aria-label={t('vanDiagram')} className="mb-3 flex gap-1.5 border-b border-border pb-3">
        {ALL_VIEWS.map((view) => {
          const count = countFor(view)
          const previews = previewMarks.filter((m) => m.view === view).length
          const on = activeView === view
          const first = marks.find((m) => m.view === view)
          return (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={on}
              aria-label={t(VIEW_LABEL_KEYS[view])}
              onClick={() => selectView(view)}
              style={{ flex: `${THUMB_FLEX[view]} 1 0` }}
              className={`relative flex min-w-0 flex-col items-stretch gap-0.5 rounded-xl border px-1 pb-1 pt-1.5 ${
                on ? 'border-accent bg-accent/15 ring-1 ring-accent' : 'border-border bg-foreground/[0.02] hover:bg-card/60'
              }`}
            >
              <ViewThumb view={view} marks={[...existingMarks, ...marks]} dimmedCount={existingMarks.length} />
              <span className={`truncate text-center text-[11px] font-semibold ${on ? 'text-foreground' : 'text-muted-foreground'}`}>
                {t(VIEW_SHORT_KEYS[view])}
              </span>
              {count > 0 && (
                <span
                  className="absolute -right-1.5 -top-2 grid h-[18px] min-w-[18px] place-items-center rounded-full border-2 border-background px-1 text-[10px] font-bold text-white"
                  style={{ background: first ? typeColor(first.damageType) : undefined }}
                >
                  {count}
                </span>
              )}
              {previews > 0 && (
                <span className="absolute -left-1.5 -top-2 inline-flex items-center rounded-full border-2 border-background bg-accent px-1 text-[10px] font-bold text-white">
                  <AppIcon name="sparkles" className="size-3" />{previews}
                </span>
              )}
            </button>
          )
        })}
      </div>

      {!readonly && (
        <>
          <div className="flex gap-1.5 overflow-x-auto pb-2" role="group" aria-label={t('damagesLabel')}>
            {(Object.keys(DAMAGE_TYPE_COLORS) as DamageType[]).map((id) => (
              <button
                key={id}
                type="button"
                aria-pressed={activeType === id}
                onClick={() => setActiveType(id)}
                style={{ color: DAMAGE_TYPE_COLORS[id], borderColor: activeType === id ? DAMAGE_TYPE_COLORS[id] : undefined }}
                className={
                  'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ' +
                  (activeType === id ? 'font-semibold' : 'border-border')
                }
              >
                <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: DAMAGE_TYPE_COLORS[id] }} />
                {t(DAMAGE_TYPE_LABEL_KEYS[id])}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1.5 pb-3">
            {TOOLS.map((tl) => (
              <button
                key={tl.id}
                type="button"
                aria-pressed={tool === tl.id}
                onClick={() => selectTool(tl.id)}
                className={
                  'shrink-0 rounded-lg border px-3 py-1.5 text-sm transition-colors ' +
                  (tool === tl.id
                    ? 'border-foreground bg-foreground text-background font-semibold'
                    : 'border-border')
                }
              >
                {tl.icon} {t(tl.labelKey)}
              </button>
            ))}
            {pendingLineStart && (
              <span className="text-xs text-accent pl-1">{t('damageLineTapEnd')}</span>
            )}
          </div>
        </>
      )}

      <div className={withList ? 'mb-4' : ''}>
        <VehicleSvgView
          plateNumber={plateNumber}
          previewMarks={previewMarks}
          onPickPoint={onPickPoint}
          view={activeView}
          existingMarks={existingMarks}
          marks={marks}
          tool={tool}
          activeType={activeType}
          readonly={readonly}
          pendingLineStart={pendingLineStart}
          draftStroke={draftStroke}
          draftZoneRef={draftZoneRef}
          setPendingLineStart={setPendingLineStart}
          setDraftStroke={setDraftStroke}
          addMark={addMark}
          removeMark={removeMark}
        />
      </div>

      {withList && (
        <MarksList
          marks={marks}
          readonly={readonly}
          onRemove={removeMark}
          numberOffset={existingMarks.length}
          onAddPhoto={onAddPhoto}
          photoPreviews={photoPreviews}
          photoStatuses={photoStatuses}
        />
      )}
    </div>
  )
}

export function MarksList({
  marks,
  readonly,
  onRemove,
  numberOffset = 0,
  onAddPhoto,
  photoPreviews,
  photoStatuses,
}: {
  marks: DamageMark[]
  readonly?: boolean
  onRemove?: (index: number) => void
  numberOffset?: number
  /** Загрузка фото к метке (мастер осмотра). */
  onAddPhoto?: (index: number, file: File) => void
  photoPreviews?: Record<number, string>
  photoStatuses?: Record<number, PhotoStatus>
}) {
  const { t } = useI18n()
  if (marks.length === 0) {
    return <p className="text-sm text-muted-foreground py-3">{readonly ? t('dmgNoOpenDamages') : t('damageMarkHint')}</p>
  }
  return (
    <div>
      {marks.map((mark, i) => (
        <div key={`${mark.view}-${i}`} className="flex items-center gap-2.5 py-2 border-b border-border text-sm">
          <span
            className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
            style={{ backgroundColor: typeColor(mark.damageType) }}
          >
            {numberOffset + i + 1}
          </span>
          <span>
            {mark.damageType ? t(DAMAGE_TYPE_LABEL_KEYS[mark.damageType]) : mark.label}
            {mark.markKind === 'line' && (
              <span className="ml-1.5 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs text-accent">{t('damageMarkKindLine')}</span>
            )}
            {mark.markKind === 'stroke' && (
              <span className="ml-1.5 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs text-accent">{t('damageMarkKindStroke')}</span>
            )}
            {mark.source === 'ai' && (
              <span className="ml-1.5 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs text-accent">{t('aiSourceBadge')}</span>
            )}
          </span>
          <span className="text-muted-foreground">
            · {zoneLabelKey(mark.view, mark.zoneId) ? t(zoneLabelKey(mark.view, mark.zoneId)!) : mark.label} · {t(VIEW_LABEL_KEYS[mark.view])}
          </span>
          {!readonly && (onAddPhoto || onRemove) && (
            <span className="ml-auto flex items-center gap-1.5">
              {photoPreviews?.[i] && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={photoPreviews[i]} alt="" className="h-7 w-7 rounded-md object-cover" />
              )}
              {photoStatuses?.[i] === 'uploading' && (
                <span aria-label={t('dmgPhotoUploading')} className="animate-pulse text-xs text-muted-foreground">
                  ⏳
                </span>
              )}
              {photoStatuses?.[i] === 'done' && (
                <span aria-label={t('dmgPhotoDone')} className="text-sm font-bold text-success">
                  ✓
                </span>
              )}
              {photoStatuses?.[i] === 'error' && (
                <span aria-label={t('dmgPhotoError')} className="text-sm font-bold text-danger">
                  ✕
                </span>
              )}
              {onAddPhoto && (
                <label
                  aria-label={t('dmgPhoto')}
                  className={
                    'rounded-lg border border-border px-2 py-1 text-xs text-muted-foreground hover:text-foreground ' +
                    (photoStatuses?.[i] === 'uploading' ? 'pointer-events-none opacity-50' : 'cursor-pointer')
                  }
                >
                  <AppIcon name="camera" className="inline size-4 -translate-y-px" />
                  <input
                    type="file"
                    accept="image/*"
                    capture="environment"
                    className="hidden"
                    onChange={(e) => {
                      const file = e.target.files?.[0]
                      if (file) onAddPhoto(i, file)
                      e.target.value = ''
                    }}
                  />
                </label>
              )}
              {onRemove && (
                <button
                  type="button"
                  onClick={() => onRemove(i)}
                  aria-label={t('removeMark')}
                  className="p-1 text-muted-foreground hover:text-foreground"
                >
                  ✕
                </button>
              )}
            </span>
          )}
        </div>
      ))}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Отрисовка одного вида + обработка меток
// ---------------------------------------------------------------------------

const TIER_CLASS = {
  outline: 'stroke-foreground/70',
  detail: 'stroke-foreground/55',
  faint: 'stroke-muted-foreground/50',
} as const

const TIER_WIDTH = { outline: 2.2, detail: 1.1, faint: 0.9 } as const
/** Толщина линий миниатюры — в пикселях экрана (vector-effect), иначе в 36 px рисунок пропадает. */
const THUMB_WIDTH = { outline: 1.1, detail: 0.6, faint: 0.5 } as const

function shapeProps(shape: SketchShape) {
  if (shape.kind === 'rect') {
    return { x: shape.x, y: shape.y, width: shape.w, height: shape.h, rx: shape.rx }
  }
  if (shape.kind === 'circle') {
    return { cx: shape.cx, cy: shape.cy, r: shape.r }
  }
  return { d: shape.d }
}

function ShapeEl({ shape, ...props }: { shape: SketchShape } & Record<string, unknown>) {
  if (shape.kind === 'rect') return <rect {...shapeProps(shape)} {...props} />
  if (shape.kind === 'circle') return <circle {...shapeProps(shape)} {...props} />
  return <path {...shapeProps(shape)} {...props} />
}

/** Немецкая табличка с госномером поверх прямоугольника номера на схеме (23.10). */
const PLATE_FONT = "'DIN Alternate', 'Roboto Condensed', 'Arial Narrow', 'Helvetica Neue', Arial, sans-serif"

function PlateEl({ layout }: { layout: PlateLayout }) {
  const { box, strip, stars, d, text, seals } = layout
  return (
    <g pointerEvents="none" aria-label={layout.value}>
      <rect x={box.x} y={box.y} width={box.w} height={box.h} rx={box.rx} fill="#ffffff" stroke="#111827" strokeWidth={1} />
      <rect x={strip.x} y={strip.y} width={strip.w} height={strip.h} rx={box.rx} fill="#003399" />
      <rect x={strip.x + strip.w - box.rx} y={strip.y} width={box.rx} height={strip.h} fill="#003399" />
      {stars.points.map((p, k) => (
        <circle key={k} cx={p.x} cy={p.y} r={stars.r} fill="#ffcc00" />
      ))}
      <text x={d.x} y={d.y} fontSize={d.fontSize} textAnchor="middle" fill="#ffffff" fontWeight={700} fontFamily={PLATE_FONT}>
        D
      </text>
      <text x={text.district.x} y={text.y} fontSize={text.fontSize} fill="#111827" fontWeight={700} fontFamily={PLATE_FONT} letterSpacing={0.2}>
        {text.district.value}
      </text>
      {text.rest && (
        <text x={text.rest.x} y={text.y} fontSize={text.fontSize} fill="#111827" fontWeight={700} fontFamily={PLATE_FONT} letterSpacing={0.2}>
          {text.rest.value}
        </text>
      )}
      {/* Печать и наклейка HU между кодом округа и буквами. */}
      {seals.map((c, k) => (
        <circle key={k} cx={c.x} cy={c.y} r={c.r} fill={k === 0 ? "#2563eb" : "#16a34a"} stroke="#ffffff" strokeWidth={0.3} />
      ))}
    </g>
  )
}

function svgPointFromClient(svg: SVGSVGElement, clientX: number, clientY: number): SketchPoint {
  const pt = svg.createSVGPoint()
  pt.x = clientX
  pt.y = clientY
  const ctm = svg.getScreenCTM()
  if (!ctm) return { x: 0, y: 0 }
  const p = pt.matrixTransform(ctm.inverse())
  return { x: Math.round(p.x * 10) / 10, y: Math.round(p.y * 10) / 10 }
}

function zoneFromEventTarget(target: EventTarget | null): { zoneId: string; labelKey: string } | null {
  const el = (target as Element | null)?.closest?.('[data-zone]')
  if (!el) return null
  return { zoneId: el.getAttribute('data-zone')!, labelKey: el.getAttribute('data-labelkey')! }
}

interface VehicleSvgViewProps {
  view: VehicleView
  existingMarks: DamageMark[]
  previewMarks?: DamageMark[]
  onPickPoint?: ((view: VehicleView, zoneId: string, labelKey: string, point: SketchPoint) => void) | null
  marks: DamageMark[]
  tool: 'point' | 'line' | 'stroke'
  activeType: DamageType
  readonly: boolean
  pendingLineStart: PendingLineStart | null
  draftStroke: SketchPoint[] | null
  draftZoneRef: React.MutableRefObject<{ zoneId: string; label: string } | null>
  plateNumber?: string | null
  setPendingLineStart: (v: PendingLineStart | null) => void
  setDraftStroke: (v: SketchPoint[] | null) => void
  addMark: (mark: DamageMark) => void
  removeMark: (index: number) => void
}

function VehicleSvgView({
  view,
  existingMarks,
  previewMarks = [],
  onPickPoint = null,
  marks,
  tool,
  activeType,
  readonly,
  pendingLineStart,
  draftStroke,
  draftZoneRef,
  setPendingLineStart,
  setDraftStroke,
  addMark,
  removeMark,
  plateNumber = null,
}: VehicleSvgViewProps) {
  const { t } = useI18n()
  const svgRef = useRef<SVGSVGElement>(null)
  const strokePointsRef = useRef<SketchPoint[]>([])
  const { data, mirrored } = sketchForView(view)
  const [, , vbWidth] = data.viewBox.split(' ').map(Number)

  // Зум = под-прямоугольник базового viewBox; вся математика кликов/меток
  // работает без изменений (getScreenCTM учитывает текущий viewBox).
  const base = parseViewBox(data.viewBox)
  const [zoomScale, setZoomScale] = useState(1)
  const [zoomCenter, setZoomCenter] = useState<SketchPoint | null>(null)
  const lastTapRef = useRef<{ time: number; x: number; y: number; addedMark: boolean } | null>(null)
  const panRef = useRef<{ startX: number; startY: number; lastX: number; lastY: number; moved: boolean } | null>(null)
  // Пан завершился движением — следующий click синтетический, метку не ставим
  const suppressClickRef = useRef(false)
  // Смена вида — сброс зума (паттерн «adjust state during render», не эффект)
  const [prevView, setPrevView] = useState(view)
  if (prevView !== view) {
    setPrevView(view)
    setZoomScale(1)
    setZoomCenter(null)
  }
  const vb =
    zoomScale > 1
      ? computeZoomedViewBox(
          base,
          zoomScale,
          zoomCenter?.x ?? base.x + base.w / 2,
          zoomCenter?.y ?? base.y + base.h / 2,
        )
      : base

  function applyZoom(scale: number, center?: SketchPoint) {
    const s = Math.min(MAX_SKETCH_ZOOM, Math.max(1, scale))
    setZoomScale(s)
    if (s === 1) setZoomCenter(null)
    else if (center) setZoomCenter(center)
  }

  function handleClick(e: ReactMouseEvent<SVGSVGElement>) {
    if (!svgRef.current) return
    if (suppressClickRef.current) {
      suppressClickRef.current = false
      return
    }
    // Двойной тап: зум 2× к точке / сброс. Метку от первого тапа убираем.
    const now = Date.now()
    const last = lastTapRef.current
    if (last && now - last.time < 350 && Math.hypot(e.clientX - last.x, e.clientY - last.y) < 30) {
      lastTapRef.current = null
      if (last.addedMark && marks.length > 0) removeMark(marks.length - 1)
      setPendingLineStart(null)
      const p = svgPointFromClient(svgRef.current, e.clientX, e.clientY)
      applyZoom(zoomScale > 1 ? 1 : 2, p)
      return
    }
    const tap = { time: now, x: e.clientX, y: e.clientY, addedMark: false }
    lastTapRef.current = tap
    if (readonly) return
    // Режим «указать точно»: клик уточняет позицию предложения ИИ, метку не добавляет
    if (onPickPoint) {
      const zone = zoneFromEventTarget(e.target)
      if (!zone) return
      const p = svgPointFromClient(svgRef.current, e.clientX, e.clientY)
      onPickPoint(view, zone.zoneId, zone.labelKey, p)
      return
    }
    if (tool === 'stroke') return
    const zone = zoneFromEventTarget(e.target)
    if (!zone) return
    const label = t(zone.labelKey)
    const p = svgPointFromClient(svgRef.current, e.clientX, e.clientY)
    if (tool === 'line') {
      if (!pendingLineStart || pendingLineStart.view !== view) {
        setPendingLineStart({ ...p, view, zoneId: zone.zoneId, label })
      } else {
        addMark({
          view,
          zoneId: pendingLineStart.zoneId,
          label: pendingLineStart.label,
          markKind: 'line',
          damageType: activeType,
          points: [
            { x: pendingLineStart.x, y: pendingLineStart.y },
            { x: p.x, y: p.y },
          ],
        })
        setPendingLineStart(null)
        tap.addedMark = true
      }
      return
    }
    addMark({ view, zoneId: zone.zoneId, label, markKind: 'point', damageType: activeType, points: [p] })
    tap.addedMark = true
  }

  function handlePointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (!svgRef.current) return
    // При зуме палец тянет схему (кроме инструмента «штрих» — он рисует)
    if (zoomScale > 1 && (readonly || onPickPoint || tool !== 'stroke')) {
      panRef.current = { startX: e.clientX, startY: e.clientY, lastX: e.clientX, lastY: e.clientY, moved: false }
      try {
        svgRef.current.setPointerCapture(e.pointerId)
      } catch {
        // указатель мог уже быть отпущен
      }
      return
    }
    if (readonly || onPickPoint || tool !== 'stroke') return
    const zone = zoneFromEventTarget(e.target)
    if (!zone) return
    e.preventDefault()
    try {
      svgRef.current.setPointerCapture(e.pointerId)
    } catch {
      // указатель мог уже быть отпущен — штрих всё равно рисуем
    }
    const p = svgPointFromClient(svgRef.current, e.clientX, e.clientY)
    strokePointsRef.current = [p]
    draftZoneRef.current = { zoneId: zone.zoneId, label: t(zone.labelKey) }
    setDraftStroke([p])
  }

  function handlePointerMove(e: ReactPointerEvent<SVGSVGElement>) {
    if (!svgRef.current) return
    const pan = panRef.current
    if (pan) {
      if (!pan.moved && Math.hypot(e.clientX - pan.startX, e.clientY - pan.startY) < PAN_TAP_THRESHOLD_PX) return
      pan.moved = true
      const rect = svgRef.current.getBoundingClientRect()
      const dx = (e.clientX - pan.lastX) * (vb.w / rect.width)
      const dy = (e.clientY - pan.lastY) * (vb.h / rect.height)
      pan.lastX = e.clientX
      pan.lastY = e.clientY
      // Схема следует за пальцем: центр движется противоположно жесту
      setZoomCenter((c) => {
        const cur = c ?? { x: base.x + base.w / 2, y: base.y + base.h / 2 }
        return { x: cur.x - dx, y: cur.y - dy }
      })
      return
    }
    if (readonly || tool !== 'stroke' || strokePointsRef.current.length === 0) return
    const p = svgPointFromClient(svgRef.current, e.clientX, e.clientY)
    const last = strokePointsRef.current[strokePointsRef.current.length - 1]
    if (Math.hypot(p.x - last.x, p.y - last.y) < STROKE_MIN_DIST) return
    strokePointsRef.current = [...strokePointsRef.current, p]
    setDraftStroke(strokePointsRef.current)
  }

  function handlePointerUp() {
    if (panRef.current) {
      if (panRef.current.moved) suppressClickRef.current = true
      panRef.current = null
      return
    }
    if (readonly || tool !== 'stroke' || strokePointsRef.current.length === 0) return
    const points = decimatePoints(strokePointsRef.current, STROKE_MIN_DIST)
    if (points.length >= 2 && draftZoneRef.current) {
      addMark({
        view,
        zoneId: draftZoneRef.current.zoneId,
        label: draftZoneRef.current.label,
        markKind: 'stroke',
        damageType: activeType,
        points,
      })
    }
    strokePointsRef.current = []
    draftZoneRef.current = null
    setDraftStroke(null)
  }

  const body = (
    <>
      {data.decor.map((decor, i) => {
        // Табличка с настоящим госномером (23.10): белое поле, синяя полоса ЕС, номер.
        const plate = decor.plate ? plateLayout(decor.shape, plateNumber) : null
        if (plate) return <PlateEl key={`decor-${i}`} layout={plate} />
        return (
        <ShapeEl
          key={`decor-${i}`}
          shape={decor.shape}
          className={
            decor.solid
              ? 'fill-foreground/70'
              : decor.glass
                ? `fill-foreground/5 ${TIER_CLASS[decor.tier]}`
                : `fill-none ${TIER_CLASS[decor.tier]}`
          }
          strokeWidth={decor.solid ? 0 : (decor.strokeWidth ?? TIER_WIDTH[decor.tier])}
          strokeLinejoin="round"
          strokeLinecap="round"
          pointerEvents="none"
        />
        )
      })}

      {data.panels.map((panel) => (
        <ShapeEl
          key={panel.id}
          shape={panel.shape}
          className={readonly ? 'fill-transparent stroke-transparent' : 'fill-transparent stroke-transparent cursor-pointer'}
          strokeWidth={10}
          strokeLinejoin="round"
          data-zone={panel.id}
          data-labelkey={panel.labelKey}
        />
      ))}
    </>
  )

  return (
    <div className="relative">
      {/* Зум: кнопки — гарантированный путь; двойной тап — быстрый */}
      <div className="absolute right-1 top-1 z-10 flex flex-col gap-1">
        <button
          type="button"
          aria-label={t('sketchZoomIn')}
          disabled={zoomScale >= MAX_SKETCH_ZOOM}
          onClick={() => applyZoom(zoomScale + 1, zoomCenter ?? undefined)}
          className="flex size-9 items-center justify-center rounded-lg border border-border bg-card/90 text-base shadow-sm disabled:opacity-40"
        >
          +
        </button>
        <button
          type="button"
          aria-label={t('sketchZoomOut')}
          disabled={zoomScale <= 1}
          onClick={() => applyZoom(zoomScale - 1, zoomCenter ?? undefined)}
          className="flex size-9 items-center justify-center rounded-lg border border-border bg-card/90 text-base shadow-sm disabled:opacity-40"
        >
          −
        </button>
        {zoomScale > 1 && (
          <button
            type="button"
            aria-label={t('sketchZoomReset')}
            onClick={() => applyZoom(1)}
            className="flex size-9 items-center justify-center rounded-lg border border-border bg-card/90 text-xs font-medium text-accent shadow-sm"
          >
            {zoomScale}×
          </button>
        )}
      </div>
      <svg
      ref={svgRef}
      viewBox={formatViewBox(vb)}
      className="w-full h-auto max-h-[420px]"
      style={{ touchAction: (!readonly && tool === 'stroke') || zoomScale > 1 ? 'none' : 'manipulation' }}
      role="img"
      aria-label={`${t('vanDiagram')}: ${t(VIEW_LABEL_KEYS[view])}`}
      onClick={handleClick}
      onPointerDown={handlePointerDown}
      onPointerMove={handlePointerMove}
      onPointerUp={handlePointerUp}
      onPointerCancel={handlePointerUp}
    >
      {mirrored ? <g transform={`translate(${vbWidth},0) scale(-1,1)`}>{body}</g> : body}

      <g>
        {existingMarks.map((mark, i) =>
          mark.view === view ? <MarkEl key={`ex-${i}`} mark={mark} num={i + 1} dimmed /> : null,
        )}
        {marks.map((mark, i) =>
          mark.view === view ? (
            <MarkEl
              key={i}
              mark={mark}
              num={existingMarks.length + i + 1}
              onRemove={readonly ? undefined : () => removeMark(i)}
            />
          ) : null,
        )}
        {previewMarks.map((mark, i) =>
          mark.view === view ? <PreviewMarkEl key={`ai-${i}`} mark={mark} /> : null,
        )}
        {pendingLineStart && pendingLineStart.view === view && (
          <circle
            cx={pendingLineStart.x}
            cy={pendingLineStart.y}
            r={6}
            className="fill-none stroke-accent"
            strokeWidth={2}
            strokeDasharray="3 3"
            pointerEvents="none"
          />
        )}
        {draftStroke && draftStroke.length >= 2 && (
          <polyline
            points={draftStroke.map((p) => `${p.x},${p.y}`).join(' ')}
            fill="none"
            stroke={typeColor(activeType)}
            strokeWidth={3}
            strokeLinecap="round"
            strokeLinejoin="round"
            pointerEvents="none"
          />
        )}
      </g>
    </svg>
    </div>
  )
}

/** Непринятое предложение ИИ: пунктирный «призрак» с бейджем «ИИ». */
function PreviewMarkEl({ mark }: { mark: DamageMark }) {
  const { t } = useI18n()
  const color = typeColor(mark.damageType)
  const points = mark.points ?? []
  if (points.length === 0) return null
  const anchor = points[0]
  return (
    <g pointerEvents="none" opacity={0.9}>
      {points.length >= 2 ? (
        <polyline
          points={points.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={2.5}
          strokeDasharray="5 4"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      ) : (
        <circle
          cx={anchor.x}
          cy={anchor.y}
          r={10}
          fill="none"
          stroke={color}
          strokeWidth={2.5}
          strokeDasharray="4 3"
        />
      )}
      <g>
        <rect x={anchor.x + 8} y={anchor.y - 22} rx={4} width={26} height={15} fill={color} />
        <text
          x={anchor.x + 21}
          y={anchor.y - 14}
          textAnchor="middle"
          dominantBaseline="central"
          fill="#fff"
          fontSize={9.5}
          fontWeight={700}
        >
          {t('aiSourceBadge')}
        </text>
      </g>
    </g>
  )
}

/**
 * Миниатюра вида для ленты: тот же рисунок (контуры без зон), линии тоньше —
 * в пикселях, а не в единицах схемы; отметки — точками без номера. Координаты
 * меток уже в системе отображаемого вида, поэтому точки кладутся поверх
 * зеркала, как на большой схеме.
 */
function ViewThumb({ view, marks, dimmedCount }: { view: VehicleView; marks: DamageMark[]; dimmedCount: number }) {
  const { data, mirrored } = sketchForView(view)
  const [, , vbWidth] = data.viewBox.split(' ').map(Number)
  const lines = data.decor.map((decor, i) => (
    <ShapeEl
      key={i}
      shape={decor.shape}
      className={decor.solid ? 'fill-foreground/70' : decor.glass ? `fill-foreground/5 ${TIER_CLASS[decor.tier]}` : `fill-none ${TIER_CLASS[decor.tier]}`}
      strokeWidth={decor.solid ? 0 : THUMB_WIDTH[decor.tier]}
      vectorEffect="non-scaling-stroke"
      strokeLinejoin="round"
      strokeLinecap="round"
    />
  ))
  return (
    <svg viewBox={THUMB_VIEWBOX[view]} className="h-9 w-full" aria-hidden="true" preserveAspectRatio="xMidYMid meet">
      {mirrored ? <g transform={`translate(${vbWidth},0) scale(-1,1)`}>{lines}</g> : lines}
      {marks.map((m, i) => {
        if (m.view !== view) return null
        const p = m.points?.[0]
        if (!p) return null
        return <circle key={i} cx={p.x} cy={p.y} r={14} fill={i < dimmedCount ? '#98a2b3' : typeColor(m.damageType)} stroke="#fff" strokeWidth={4} />
      })}
    </svg>
  )
}

function MarkEl({
  mark,
  num,
  onRemove,
  dimmed = false,
}: {
  mark: DamageMark
  num: number
  onRemove?: () => void
  /** Уже зафиксированная метка: серая, некликабельная (закрывается только ремонтом). */
  dimmed?: boolean
}) {
  const color = dimmed ? '#98a2b3' : typeColor(mark.damageType)
  const points = mark.points ?? []
  const remove = onRemove
    ? (e: ReactMouseEvent) => {
        e.stopPropagation()
        onRemove()
      }
    : undefined
  const interactive = remove ? { onClick: remove, className: 'cursor-pointer' } : {}

  const pin = (x: number, y: number, r = 12, fontSize = 12) => (
    <g {...interactive}>
      <circle cx={x} cy={y} r={r} fill={color} stroke="#fff" strokeWidth={2.5} />
      <text
        x={x}
        y={y + 0.5}
        textAnchor="middle"
        dominantBaseline="central"
        fill="#fff"
        fontSize={fontSize}
        fontWeight={700}
        pointerEvents="none"
      >
        {num}
      </text>
    </g>
  )

  const wrapProps = dimmed ? { opacity: 0.45, pointerEvents: 'none' as const } : {}

  if (mark.markKind === 'point' && points.length === 1) {
    return <g {...wrapProps}>{pin(points[0].x, points[0].y)}</g>
  }
  if (mark.markKind === 'line' && points.length === 2) {
    const [a, b] = points
    return (
      <g {...wrapProps}>
        <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke={color} strokeWidth={3.5} strokeLinecap="round" {...interactive} />
        {pin((a.x + b.x) / 2, (a.y + b.y) / 2)}
      </g>
    )
  }
  if (mark.markKind === 'stroke' && points.length >= 2) {
    return (
      <g {...wrapProps}>
        <polyline
          points={points.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          {...interactive}
        />
        {pin(points[0].x, points[0].y, 9, 10)}
      </g>
    )
  }
  return null
}
