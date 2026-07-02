'use client'

// Схема осмотра фургона (5 сторон) для отметки повреждений.
// Рисунок и кликабельные панели приходят из van-sketch/paths.ts —
// единого источника правды для интерактива и печатного бланка.

import { useState, useTransition, type KeyboardEvent } from 'react'
import type { VehicleView, DamageMark } from '@/types/vehicle-inspection'
import { saveVehicleInspection } from '@/lib/actions/vehicle-inspection-actions'
import { useI18n } from '@/lib/i18n/context'
import {
  sketchForView,
  type SketchShape,
  type SketchPanel,
} from '@/components/fleet/van-sketch/paths'

const ALL_VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']

const VIEW_LABEL_KEYS: Record<VehicleView, string> = {
  front: 'viewFront',
  rear: 'viewRear',
  left: 'viewLeft',
  right: 'viewRight',
  top: 'viewTop',
}

function zoneKey(view: VehicleView, zoneId: string): string {
  return `${view}:${zoneId}`
}

interface VanDamageInspectorProps {
  vehicleId: string
  onSaved?: (inspectionId: string) => void
}

export function VanDamageInspector({ vehicleId, onSaved }: VanDamageInspectorProps) {
  const { t } = useI18n()
  const [activeView, setActiveView] = useState<VehicleView>('front')
  const [damages, setDamages] = useState<Map<string, DamageMark>>(new Map())
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function toggleZone(view: VehicleView, panel: SketchPanel) {
    setDamages((prev) => {
      const next = new Map(prev)
      const key = zoneKey(view, panel.id)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.set(key, { view, zoneId: panel.id, label: t(panel.labelKey) })
      }
      return next
    })
  }

  function removeDamage(key: string) {
    setDamages((prev) => {
      const next = new Map(prev)
      next.delete(key)
      return next
    })
  }

  function handleSave() {
    setError(null)
    startTransition(async () => {
      const result = await saveVehicleInspection(vehicleId, Array.from(damages.values()))
      if (result.success && result.inspectionId) {
        setDamages(new Map())
        onSaved?.(result.inspectionId)
      } else {
        setError(result.error ?? t('inspectionSaveError'))
      }
    })
  }

  const countFor = (view: VehicleView) =>
    Array.from(damages.values()).filter((d) => d.view === view).length

  return (
    <div className="w-full">
      <div role="tablist" aria-label={t('vanDiagram')} className="flex flex-wrap gap-2 border-b border-border pb-3 mb-4">
        {ALL_VIEWS.map((view) => {
          const count = countFor(view)
          return (
            <button
              key={view}
              type="button"
              role="tab"
              aria-selected={activeView === view}
              onClick={() => setActiveView(view)}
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

      <div className="mb-6">
        <VehicleSvgView view={activeView} damages={damages} onToggleZone={toggleZone} />
      </div>

      <div className="flex items-center justify-between mb-2">
        <span className="text-sm text-muted-foreground">{t('damagesLabel')}</span>
        <span className="text-sm text-muted-foreground">
          {t('damagesMarked')}: <span className="font-medium text-foreground">{damages.size}</span>
        </span>
      </div>

      <div className="mb-4">
        {damages.size === 0 ? (
          <p className="text-sm text-muted-foreground py-3">{t('damageClickHint')}</p>
        ) : (
          Array.from(damages.entries()).map(([key, damage]) => (
            <div key={key} className="flex items-center justify-between py-2 border-b border-border text-sm">
              <span>
                <span className="text-muted-foreground">{t(VIEW_LABEL_KEYS[damage.view])} · </span>
                {damage.label}
              </span>
              <button
                type="button"
                onClick={() => removeDamage(key)}
                aria-label={t('removeMark')}
                className="text-muted-foreground hover:text-foreground p-1"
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
// Отрисовка одного вида из данных van-sketch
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

function ShapeEl({
  shape,
  ...props
}: { shape: SketchShape } & Record<string, unknown>) {
  if (shape.kind === 'rect') return <rect {...shapeProps(shape)} {...props} />
  if (shape.kind === 'circle') return <circle {...shapeProps(shape)} {...props} />
  return <path {...shapeProps(shape)} {...props} />
}

interface VehicleSvgViewProps {
  view: VehicleView
  damages: Map<string, DamageMark>
  onToggleZone: (view: VehicleView, panel: SketchPanel) => void
}

function VehicleSvgView({ view, damages, onToggleZone }: VehicleSvgViewProps) {
  const { t } = useI18n()
  const { data, mirrored } = sketchForView(view)
  const [, , vbWidth] = data.viewBox.split(' ').map(Number)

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

      {data.panels.map((panel) => {
        const key = zoneKey(view, panel.id)
        const isDamaged = damages.has(key)

        const handleKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onToggleZone(view, panel)
          }
        }

        return (
          <ShapeEl
            key={panel.id}
            shape={panel.shape}
            className={
              isDamaged
                ? 'fill-danger/20 stroke-danger cursor-pointer transition-colors'
                : 'fill-transparent stroke-transparent hover:fill-accent/15 cursor-pointer transition-colors'
            }
            strokeWidth={isDamaged ? 2 : 10}
            strokeLinejoin="round"
            role="button"
            tabIndex={0}
            aria-pressed={isDamaged}
            aria-label={t(panel.labelKey)}
            onClick={() => onToggleZone(view, panel)}
            onKeyDown={handleKeyDown}
          />
        )
      })}
    </>
  )

  return (
    <svg
      viewBox={data.viewBox}
      className="w-full h-auto max-h-[420px]"
      role="img"
      aria-label={`${t('vanDiagram')}: ${t(VIEW_LABEL_KEYS[view])}`}
    >
      {mirrored ? <g transform={`translate(${vbWidth},0) scale(-1,1)`}>{body}</g> : body}
    </svg>
  )
}
