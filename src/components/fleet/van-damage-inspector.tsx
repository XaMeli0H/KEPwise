'use client'

/**
 * Схема осмотра фургона (5 сторон) для отметки повреждений.
 *
 * Перед использованием проверьте:
 * 1. saveVehicleInspection из '@/lib/actions/vehicle-inspection-actions' —
 *    поправьте там путь к серверному Supabase-клиенту, если нужно.
 * 2. Тексты интерфейса захардкожены на русском намеренно: сигнатуру вашего
 *    useI18n() я не знаю, поэтому не стал её угадывать, чтобы не сломать
 *    сборку. Строки, которые стоит завести как ключи i18n, помечены `// i18n`.
 * 3. <button> здесь — обычный HTML-button на Tailwind-классах (bg-primary,
 *    text-muted-foreground и т.п. — по образцу bg-card из вашего описания).
 *    Замените на components/ui/Button, если нужно единообразие с остальным UI.
 */

import { useState, useTransition, type KeyboardEvent } from 'react'
import type { VehicleView, DamageMark } from '@/types/vehicle-inspection'
import { saveVehicleInspection } from '@/lib/actions/vehicle-inspection-actions'

type ZoneShape = 'rect' | 'circle' | 'polygon'

interface ZoneDefinition {
  id: string
  fallbackLabel: string // i18n
  shape: ZoneShape
  x?: number
  y?: number
  width?: number
  height?: number
  rx?: number
  cx?: number
  cy?: number
  r?: number
  points?: string
}

type Outline =
  | { type: 'rect'; x: number; y: number; width: number; height: number; rx: number }
  | { type: 'path'; d: string }

const FRONT_ZONES: ZoneDefinition[] = [
  { id: 'windshield', fallbackLabel: 'Лобовое стекло', shape: 'rect', x: 210, y: 50, width: 220, height: 58, rx: 10 },
  { id: 'hood', fallbackLabel: 'Капот', shape: 'rect', x: 215, y: 100, width: 210, height: 22, rx: 4 },
  { id: 'grille', fallbackLabel: 'Решётка радиатора', shape: 'rect', x: 255, y: 128, width: 130, height: 34, rx: 4 },
  { id: 'headlight-left', fallbackLabel: 'Левая фара', shape: 'rect', x: 195, y: 128, width: 48, height: 32, rx: 4 },
  { id: 'headlight-right', fallbackLabel: 'Правая фара', shape: 'rect', x: 397, y: 128, width: 48, height: 32, rx: 4 },
  { id: 'bumper-front', fallbackLabel: 'Передний бампер', shape: 'rect', x: 175, y: 178, width: 290, height: 34, rx: 8 },
  { id: 'mirror-left', fallbackLabel: 'Левое зеркало', shape: 'rect', x: 140, y: 85, width: 24, height: 42, rx: 8 },
  { id: 'mirror-right', fallbackLabel: 'Правое зеркало', shape: 'rect', x: 476, y: 85, width: 24, height: 42, rx: 8 },
]

const REAR_ZONES: ZoneDefinition[] = [
  { id: 'door-rear-left', fallbackLabel: 'Левая задняя дверь', shape: 'rect', x: 173, y: 50, width: 147, height: 165, rx: 6 },
  { id: 'door-rear-right', fallbackLabel: 'Правая задняя дверь', shape: 'rect', x: 320, y: 50, width: 147, height: 165, rx: 6 },
  { id: 'taillight-left', fallbackLabel: 'Левый задний фонарь', shape: 'rect', x: 148, y: 140, width: 22, height: 55, rx: 4 },
  { id: 'taillight-right', fallbackLabel: 'Правый задний фонарь', shape: 'rect', x: 470, y: 140, width: 22, height: 55, rx: 4 },
  { id: 'bumper-rear', fallbackLabel: 'Задний бампер', shape: 'rect', x: 163, y: 222, width: 314, height: 28, rx: 8 },
]

const SIDE_ZONES: ZoneDefinition[] = [
  { id: 'windshield-side', fallbackLabel: 'Лобовое стекло', shape: 'polygon', points: '108,92 152,70 152,116 110,128' },
  { id: 'door-front', fallbackLabel: 'Передняя дверь', shape: 'rect', x: 152, y: 78, width: 95, height: 82, rx: 6 },
  { id: 'door-sliding', fallbackLabel: 'Сдвижная дверь', shape: 'rect', x: 255, y: 78, width: 150, height: 82, rx: 6 },
  { id: 'panel-rear', fallbackLabel: 'Задняя боковая панель', shape: 'rect', x: 415, y: 78, width: 145, height: 82, rx: 6 },
  { id: 'sill', fallbackLabel: 'Порог', shape: 'rect', x: 152, y: 158, width: 408, height: 10, rx: 2 },
  { id: 'wheel-front', fallbackLabel: 'Переднее колесо', shape: 'circle', cx: 200, cy: 168, r: 30 },
  { id: 'wheel-rear', fallbackLabel: 'Заднее колесо', shape: 'circle', cx: 505, cy: 168, r: 30 },
]

const TOP_ZONES: ZoneDefinition[] = [
  { id: 'roof-front', fallbackLabel: 'Передняя часть крыши', shape: 'rect', x: 90, y: 50, width: 460, height: 50, rx: 4 },
  { id: 'roof-middle', fallbackLabel: 'Центральная часть крыши', shape: 'rect', x: 90, y: 100, width: 460, height: 60, rx: 4 },
  { id: 'roof-rear', fallbackLabel: 'Задняя часть крыши', shape: 'rect', x: 90, y: 160, width: 460, height: 50, rx: 4 },
  { id: 'roof-vent', fallbackLabel: 'Вентиляция/люк', shape: 'rect', x: 270, y: 115, width: 100, height: 42, rx: 8 },
]

const VIEW_ZONES: Record<VehicleView, ZoneDefinition[]> = {
  front: FRONT_ZONES,
  rear: REAR_ZONES,
  left: SIDE_ZONES,
  right: SIDE_ZONES,
  top: TOP_ZONES,
}

const VIEW_LABELS: Record<VehicleView, string> = {
  front: 'Перед', // i18n
  rear: 'Зад', // i18n
  left: 'Левая сторона', // i18n
  right: 'Правая сторона', // i18n
  top: 'Крыша', // i18n
}

const OUTLINES: Record<VehicleView, Outline> = {
  front: { type: 'rect', x: 170, y: 40, width: 300, height: 180, rx: 18 },
  rear: { type: 'rect', x: 170, y: 45, width: 300, height: 175, rx: 10 },
  left: { type: 'path', d: 'M70,160 L70,135 Q70,100 105,90 L150,68 L545,68 Q575,68 575,98 L575,160 Z' },
  right: { type: 'path', d: 'M70,160 L70,135 Q70,100 105,90 L150,68 L545,68 Q575,68 575,98 L575,160 Z' },
  top: { type: 'rect', x: 90, y: 50, width: 460, height: 160, rx: 18 },
}

const ALL_VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']

function zoneKey(view: VehicleView, zoneId: string): string {
  return `${view}:${zoneId}`
}

interface VanDamageInspectorProps {
  vehicleId: string
  onSaved?: (inspectionId: string) => void
}

export function VanDamageInspector({ vehicleId, onSaved }: VanDamageInspectorProps) {
  const [activeView, setActiveView] = useState<VehicleView>('front')
  const [damages, setDamages] = useState<Map<string, DamageMark>>(new Map())
  const [isPending, startTransition] = useTransition()
  const [error, setError] = useState<string | null>(null)

  function toggleZone(view: VehicleView, zone: ZoneDefinition) {
    setDamages((prev) => {
      const next = new Map(prev)
      const key = zoneKey(view, zone.id)
      if (next.has(key)) {
        next.delete(key)
      } else {
        next.set(key, { view, zoneId: zone.id, label: zone.fallbackLabel })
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
        setError(result.error ?? 'Не удалось сохранить осмотр') // i18n
      }
    })
  }

  return (
    <div className="w-full">
      <div role="tablist" aria-label="Стороны фургона" className="flex flex-wrap gap-2 border-b border-border pb-3 mb-4">
        {ALL_VIEWS.map((view) => (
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
            {VIEW_LABELS[view]}
          </button>
        ))}
      </div>

      <div className="mb-6">
        <VehicleSvgView
          view={activeView}
          zones={VIEW_ZONES[activeView]}
          outline={OUTLINES[activeView]}
          damages={damages}
          onToggleZone={toggleZone}
          mirror={activeView === 'right'}
        />
      </div>

      <div className="flex items-center justify-between mb-2">
        <span className="text-sm text-muted-foreground">Повреждения</span>
        <span className="text-sm text-muted-foreground">
          Отмечено: <span className="font-medium text-foreground">{damages.size}</span>
        </span>
      </div>

      <div className="mb-4">
        {damages.size === 0 ? (
          <p className="text-sm text-muted-foreground py-3">
            Нажмите на часть кузова на схеме, чтобы отметить повреждение
          </p>
        ) : (
          Array.from(damages.entries()).map(([key, damage]) => (
            <div key={key} className="flex items-center justify-between py-2 border-b border-border text-sm">
              <span>
                <span className="text-muted-foreground">{VIEW_LABELS[damage.view]} · </span>
                {damage.label}
              </span>
              <button
                type="button"
                onClick={() => removeDamage(key)}
                aria-label="Удалить отметку"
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
        {isPending ? 'Сохранение…' : 'Сохранить осмотр'}
      </button>
    </div>
  )
}

interface VehicleSvgViewProps {
  view: VehicleView
  zones: ZoneDefinition[]
  outline: Outline
  damages: Map<string, DamageMark>
  onToggleZone: (view: VehicleView, zone: ZoneDefinition) => void
  mirror?: boolean
}

function VehicleSvgView({ view, zones, outline, damages, onToggleZone, mirror }: VehicleSvgViewProps) {
  const body = (
    <>
      {outline.type === 'path' ? (
        <path d={outline.d} fill="none" className="stroke-border" strokeWidth={1.5} pointerEvents="none" />
      ) : (
        <rect
          x={outline.x}
          y={outline.y}
          width={outline.width}
          height={outline.height}
          rx={outline.rx}
          fill="none"
          className="stroke-border"
          strokeWidth={1.5}
          pointerEvents="none"
        />
      )}

      {view === 'rear' && (
        <line x1={320} y1={50} x2={320} y2={215} className="stroke-border" strokeWidth={1} pointerEvents="none" />
      )}

      {zones.map((zone) => {
        const key = zoneKey(view, zone.id)
        const isDamaged = damages.has(key)
        const className = isDamaged
          ? 'fill-danger/15 stroke-danger cursor-pointer transition-colors'
          : 'fill-card stroke-border hover:stroke-accent cursor-pointer transition-colors'

        const handleKeyDown = (e: KeyboardEvent) => {
          if (e.key === 'Enter' || e.key === ' ') {
            e.preventDefault()
            onToggleZone(view, zone)
          }
        }

        const sharedProps = {
          className,
          strokeWidth: 1.5,
          role: 'button' as const,
          tabIndex: 0,
          'aria-pressed': isDamaged,
          'aria-label': zone.fallbackLabel,
          onClick: () => onToggleZone(view, zone),
          onKeyDown: handleKeyDown,
        }

        if (zone.shape === 'rect') {
          return (
            <rect key={zone.id} {...sharedProps} x={zone.x} y={zone.y} width={zone.width} height={zone.height} rx={zone.rx} />
          )
        }
        if (zone.shape === 'circle') {
          return <circle key={zone.id} {...sharedProps} cx={zone.cx} cy={zone.cy} r={zone.r} />
        }
        return <polygon key={zone.id} {...sharedProps} points={zone.points} />
      })}

      {(view === 'left' || view === 'right') && (
        <>
          <rect x={164} y={84} width={70} height={30} rx={4} className="fill-background stroke-border" strokeWidth={1} pointerEvents="none" />
          <circle cx={200} cy={168} r={11} fill="none" className="stroke-muted-foreground" strokeWidth={1} pointerEvents="none" />
          <circle cx={505} cy={168} r={11} fill="none" className="stroke-muted-foreground" strokeWidth={1} pointerEvents="none" />
        </>
      )}
    </>
  )

  return (
    <svg viewBox="0 0 640 260" className="w-full h-auto" role="img" aria-label={`Схема фургона: ${VIEW_LABELS[view]}`}>
      {mirror ? <g transform="translate(640,0) scale(-1,1)">{body}</g> : body}
    </svg>
  )
}
