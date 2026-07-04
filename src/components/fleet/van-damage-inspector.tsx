'use client'

// Схема осмотра фургона (5 сторон) для отметки повреждений.
// Метки точечные: пин (тап), линия (два тапа), карандаш (свободный штрих).
// Рисунок и хит-зоны приходят из van-sketch/paths.ts — единого источника
// правды для интерактива и печатного бланка. Координаты меток хранятся
// в системе viewBox отображаемого вида; слой меток рисуется вне
// зеркалирующего трансформа (вид «право»), поэтому пересчёт не нужен.

import {
  useRef,
  useState,
  useTransition,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
} from 'react'
import type {
  VehicleView,
  DamageMark,
  DamageType,
  MarkKind,
  SketchPoint,
} from '@/types/vehicle-inspection'
import { saveVehicleInspection } from '@/lib/actions/vehicle-inspection-actions'
import { decimatePoints } from '@/lib/fleet/damage-marks'
import { useI18n } from '@/lib/i18n/context'
import {
  sketchForView,
  type SketchShape,
} from '@/components/fleet/van-sketch/paths'

const ALL_VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']

const VIEW_LABEL_KEYS: Record<VehicleView, string> = {
  front: 'viewFront',
  rear: 'viewRear',
  left: 'viewLeft',
  right: 'viewRight',
  top: 'viewTop',
}

const DAMAGE_TYPES: { id: DamageType; labelKey: string; color: string }[] = [
  { id: 'scratch', labelKey: 'damageTypeScratch', color: '#e11d48' },
  { id: 'dent', labelKey: 'damageTypeDent', color: '#d97706' },
  { id: 'chip', labelKey: 'damageTypeChip', color: '#7c3aed' },
  { id: 'glass_crack', labelKey: 'damageTypeGlassCrack', color: '#0284c7' },
  { id: 'rust', labelKey: 'damageTypeRust', color: '#a16207' },
  { id: 'other', labelKey: 'damageTypeOther', color: '#64748b' },
]

const TOOLS: { id: Extract<MarkKind, 'point' | 'line' | 'stroke'>; labelKey: string; icon: string }[] = [
  { id: 'point', labelKey: 'damageToolPoint', icon: '📍' },
  { id: 'line', labelKey: 'damageToolLine', icon: '〰' },
  { id: 'stroke', labelKey: 'damageToolDraw', icon: '✏️' },
]

/** Минимальная дистанция между точками штриха (координаты viewBox). */
const STROKE_MIN_DIST = 3

const typeColor = (id: DamageType | null | undefined) =>
  DAMAGE_TYPES.find((t) => t.id === id)?.color ?? '#64748b'

interface VanDamageInspectorProps {
  vehicleId: string
  onSaved?: (inspectionId: string) => void
}

interface PendingLineStart extends SketchPoint {
  view: VehicleView
  zoneId: string
  label: string
}

export function VanDamageInspector({ vehicleId, onSaved }: VanDamageInspectorProps) {
  const { t } = useI18n()
  const [activeView, setActiveView] = useState<VehicleView>('front')
  const [activeType, setActiveType] = useState<DamageType>('scratch')
  const [tool, setTool] = useState<'point' | 'line' | 'stroke'>('point')
  const [marks, setMarks] = useState<DamageMark[]>([])
  const [pendingLineStart, setPendingLineStart] = useState<PendingLineStart | null>(null)
  const [draftStroke, setDraftStroke] = useState<SketchPoint[] | null>(null)
  const draftZoneRef = useRef<{ zoneId: string; label: string } | null>(null)
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function selectView(view: VehicleView) {
    setActiveView(view)
    setPendingLineStart(null)
  }

  function selectTool(next: 'point' | 'line' | 'stroke') {
    setTool(next)
    setPendingLineStart(null)
  }

  function addMark(mark: DamageMark) {
    setMarks((prev) => [...prev, mark])
  }

  function removeMark(index: number) {
    setMarks((prev) => prev.filter((_, i) => i !== index))
  }

  function handleSave() {
    setError(null)
    startTransition(async () => {
      const result = await saveVehicleInspection(vehicleId, marks)
      if (result.success && result.inspectionId) {
        setMarks([])
        onSaved?.(result.inspectionId)
      } else {
        setError(result.error ?? t('inspectionSaveError'))
      }
    })
  }

  const countFor = (view: VehicleView) => marks.filter((m) => m.view === view).length

  return (
    <div className="w-full">
      <div role="tablist" aria-label={t('vanDiagram')} className="flex flex-wrap gap-2 border-b border-border pb-3 mb-3">
        {ALL_VIEWS.map((view) => {
          const count = countFor(view)
          return (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={activeView === view}
              onClick={() => selectView(view)}
              className={
                activeView === view
                  ? 'px-3 py-2 rounded-md text-sm border border-border bg-card text-foreground'
                  : 'px-3 py-2 rounded-md text-sm border border-transparent text-muted-foreground hover:bg-card/60'
              }
            >
              {t(VIEW_LABEL_KEYS[view])}
              {count > 0 && (
                <span className="ml-1.5 inline-flex items-center justify-center rounded-full bg-danger/15 text-danger text-xs font-medium px-1.5 min-w-5">
                  {count}
                </span>
              )}
            </button>
          )
        })}
      </div>

      <div className="flex gap-1.5 overflow-x-auto pb-2" role="group" aria-label={t('damagesLabel')}>
        {DAMAGE_TYPES.map((dt) => (
          <button
            key={dt.id}
            type="button"
            aria-pressed={activeType === dt.id}
            onClick={() => setActiveType(dt.id)}
            style={{ color: dt.color, borderColor: activeType === dt.id ? dt.color : undefined }}
            className={
              'flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1.5 text-sm transition-colors ' +
              (activeType === dt.id ? 'font-semibold' : 'border-border')
            }
          >
            <span className="h-2.5 w-2.5 rounded-full" style={{ backgroundColor: dt.color }} />
            {t(dt.labelKey)}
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

      <div className="mb-6">
        <VehicleSvgView
          view={activeView}
          marks={marks}
          tool={tool}
          activeType={activeType}
          pendingLineStart={pendingLineStart}
          draftStroke={draftStroke}
          draftZoneRef={draftZoneRef}
          setPendingLineStart={setPendingLineStart}
          setDraftStroke={setDraftStroke}
          addMark={addMark}
          removeMark={removeMark}
        />
      </div>

      <div className="flex items-center justify-between mb-2">
        <span className="text-sm text-muted-foreground">{t('damagesLabel')}</span>
        <span className="text-sm text-muted-foreground">
          {t('damagesMarked')}: <span className="font-medium text-foreground">{marks.length}</span>
        </span>
      </div>

      <div className="mb-4">
        {marks.length === 0 ? (
          <p className="text-sm text-muted-foreground py-3">{t('damageMarkHint')}</p>
        ) : (
          marks.map((mark, i) => (
            <div key={`${mark.view}-${i}`} className="flex items-center gap-2.5 py-2 border-b border-border text-sm">
              <span
                className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
                style={{ backgroundColor: typeColor(mark.damageType) }}
              >
                {i + 1}
              </span>
              <span>
                {mark.damageType ? t(DAMAGE_TYPES.find((d) => d.id === mark.damageType)!.labelKey) : mark.label}
                {mark.markKind === 'line' && (
                  <span className="ml-1.5 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs text-accent">{t('damageMarkKindLine')}</span>
                )}
                {mark.markKind === 'stroke' && (
                  <span className="ml-1.5 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs text-accent">{t('damageMarkKindStroke')}</span>
                )}
              </span>
              <span className="text-muted-foreground">
                · {mark.label} · {t(VIEW_LABEL_KEYS[mark.view])}
              </span>
              <button
                type="button"
                onClick={() => removeMark(i)}
                aria-label={t('removeMark')}
                className="ml-auto p-1 text-muted-foreground hover:text-foreground"
              >
                ✕
              </button>
            </div>
          ))
        )}
      </div>

      {error && <p className="text-sm text-danger mb-3">{error}</p>}

      <button
        type="button"
        onClick={handleSave}
        disabled={isPending}
        className="w-full sm:w-auto px-4 py-2 rounded-md bg-accent text-accent-foreground text-sm font-medium disabled:opacity-60"
      >
        {isPending ? t('inspectionSaving') : t('inspectionSave')}
      </button>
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
  marks: DamageMark[]
  tool: 'point' | 'line' | 'stroke'
  activeType: DamageType
  pendingLineStart: PendingLineStart | null
  draftStroke: SketchPoint[] | null
  draftZoneRef: React.MutableRefObject<{ zoneId: string; label: string } | null>
  setPendingLineStart: (v: PendingLineStart | null) => void
  setDraftStroke: (v: SketchPoint[] | null) => void
  addMark: (mark: DamageMark) => void
  removeMark: (index: number) => void
}

function VehicleSvgView({
  view,
  marks,
  tool,
  activeType,
  pendingLineStart,
  draftStroke,
  draftZoneRef,
  setPendingLineStart,
  setDraftStroke,
  addMark,
  removeMark,
}: VehicleSvgViewProps) {
  const { t } = useI18n()
  const svgRef = useRef<SVGSVGElement>(null)
  const strokePointsRef = useRef<SketchPoint[]>([])
  const { data, mirrored } = sketchForView(view)
  const [, , vbWidth] = data.viewBox.split(' ').map(Number)

  function handleClick(e: ReactMouseEvent<SVGSVGElement>) {
    if (tool === 'stroke' || !svgRef.current) return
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
      }
      return
    }
    addMark({ view, zoneId: zone.zoneId, label, markKind: 'point', damageType: activeType, points: [p] })
  }

  function handlePointerDown(e: ReactPointerEvent<SVGSVGElement>) {
    if (tool !== 'stroke' || !svgRef.current) return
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
    if (tool !== 'stroke' || strokePointsRef.current.length === 0 || !svgRef.current) return
    const p = svgPointFromClient(svgRef.current, e.clientX, e.clientY)
    const last = strokePointsRef.current[strokePointsRef.current.length - 1]
    if (Math.hypot(p.x - last.x, p.y - last.y) < STROKE_MIN_DIST) return
    strokePointsRef.current = [...strokePointsRef.current, p]
    setDraftStroke(strokePointsRef.current)
  }

  function handlePointerUp() {
    if (tool !== 'stroke' || strokePointsRef.current.length === 0) return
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
      {data.decor.map((decor, i) => (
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
      ))}

      {data.panels.map((panel) => (
        <ShapeEl
          key={panel.id}
          shape={panel.shape}
          className="fill-transparent stroke-transparent cursor-pointer"
          strokeWidth={10}
          strokeLinejoin="round"
          data-zone={panel.id}
          data-labelkey={panel.labelKey}
        />
      ))}
    </>
  )

  return (
    <svg
      ref={svgRef}
      viewBox={data.viewBox}
      className="w-full h-auto max-h-[420px]"
      style={{ touchAction: tool === 'stroke' ? 'none' : 'manipulation' }}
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
        {marks.map((mark, i) =>
          mark.view === view ? (
            <MarkEl key={i} mark={mark} num={i + 1} onRemove={() => removeMark(i)} />
          ) : null,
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
  )
}

function MarkEl({ mark, num, onRemove }: { mark: DamageMark; num: number; onRemove: () => void }) {
  const color = typeColor(mark.damageType)
  const points = mark.points ?? []
  const remove = (e: ReactMouseEvent) => {
    e.stopPropagation()
    onRemove()
  }

  const pin = (x: number, y: number, r = 12, fontSize = 12) => (
    <g onClick={remove} className="cursor-pointer">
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

  if (mark.markKind === 'point' && points.length === 1) {
    return pin(points[0].x, points[0].y)
  }
  if (mark.markKind === 'line' && points.length === 2) {
    const [a, b] = points
    return (
      <g>
        <line
          x1={a.x}
          y1={a.y}
          x2={b.x}
          y2={b.y}
          stroke={color}
          strokeWidth={3.5}
          strokeLinecap="round"
          onClick={remove}
          className="cursor-pointer"
        />
        {pin((a.x + b.x) / 2, (a.y + b.y) / 2)}
      </g>
    )
  }
  if (mark.markKind === 'stroke' && points.length >= 2) {
    return (
      <g>
        <polyline
          points={points.map((p) => `${p.x},${p.y}`).join(' ')}
          fill="none"
          stroke={color}
          strokeWidth={3}
          strokeLinecap="round"
          strokeLinejoin="round"
          onClick={remove}
          className="cursor-pointer"
        />
        {pin(points[0].x, points[0].y, 9, 10)}
      </g>
    )
  }
  return null
}
