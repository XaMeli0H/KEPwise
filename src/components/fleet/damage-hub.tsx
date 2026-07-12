'use client'

// Хаб повреждений машины: текущее состояние (открытые метки, read-only),
// мастера осмотра/ремонта, история сессий (доказательная база).

import { useState } from 'react'
import { createPortal } from 'react-dom'
import { useRouter } from 'next/navigation'
import type {
  DamageMark,
  DamageResolution,
  SignatureRole,
} from '@/types/vehicle-inspection'
import { useI18n } from '@/lib/i18n/context'
import { AppIcon } from '@/components/ui/app-icon'
import { DAMAGE_TYPE_LABEL_KEYS, VIEW_LABEL_KEYS, zoneLabelKey } from '@/lib/fleet/damage-marks'
import {
  DamageMarksEditor,
  MarksList,
  typeColor,
} from '@/components/fleet/van-damage-inspector'
import { InspectionWizard, type DriverOption } from '@/components/fleet/inspection-wizard'
import { RepairWizard } from '@/components/fleet/repair-wizard'

/** Метка из БД (с id) для хаба/ремонта. */
export interface HubMark extends DamageMark {
  id: string
}

export interface HubSignature {
  role: SignatureRole
  name: string
  /** Подписанный (signed) URL картинки, может истечь — история всё равно читаема. */
  url: string | null
}

export interface HubInspection {
  id: string
  dateStr: string
  culpritName: string | null
  culpritNote: string | null
  /** Машинный перевод заметки на язык зрителя (оригинал — первичен). */
  culpritNoteTr?: string | null
  estimate: number | null
  estimateNote: string | null
  estimateNoteTr?: string | null
  marks: HubMark[]
  signatures: HubSignature[]
}

export interface HubRepairItem {
  mark: HubMark
  resolution: DamageResolution
}

export interface HubRepair {
  id: string
  dateStr: string
  note: string | null
  noteTr?: string | null
  actualCost: number | null
  items: HubRepairItem[]
}

export type HubHistoryEntry =
  | { kind: 'inspection'; date: string; inspection: HubInspection }
  | { kind: 'repair'; date: string; repair: HubRepair }

function ReportLink({ vehicleId, sessionId }: { vehicleId: string; sessionId: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const url = `/fleet/${vehicleId}/damage/report/${sessionId}`
  return (
    <>
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation()
          setOpen(true)
        }}
        className="inline-flex items-center gap-1 rounded-lg border border-border px-2.5 py-1 text-xs text-muted-foreground hover:text-foreground"
      >
        <AppIcon name="file" className="size-3.5" /> {t('dmgReport')}
      </button>
      {open &&
        createPortal(
          <div className="fixed inset-0 z-[100] flex flex-col bg-black/60" onClick={() => setOpen(false)}>
            <div
              className="mx-auto flex h-full w-full max-w-3xl flex-col overflow-hidden bg-white sm:my-4 sm:h-[calc(100%-2rem)] sm:rounded-2xl"
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between gap-2 border-b border-black/10 px-3 py-2">
                <button
                  type="button"
                  onClick={() => setOpen(false)}
                  className="rounded-lg bg-black/5 px-3 py-1.5 text-sm text-black/70"
                >
                  ← {t('back')}
                </button>
                <a href={url} target="_blank" rel="noopener" className="text-xs text-black/50 underline">
                  ↗
                </a>
              </div>
              <iframe src={url} title={t('dmgReport')} className="h-full w-full flex-1" allow="web-share" />
            </div>
          </div>,
          document.body,
        )}
    </>
  )
}

interface DamageHubProps {
  vehicleId: string
  orgId: string
  openMarks: HubMark[]
  history: HubHistoryEntry[]
  drivers: DriverOption[]
  inspectorName: string
  /** Vision-анализ фото доступен (настроен ключ Anthropic). */
  aiEnabled?: boolean
  /** Стартовый экран: 'inspect' — сразу мастер осмотра (переход из пикера автопарка). */
  initialScreen?: 'hub' | 'inspect'
}

export function DamageHub({ vehicleId, orgId, openMarks: openMarksProp, history, drivers, inspectorName, aiEnabled = false, initialScreen = 'hub' }: DamageHubProps) {
  const { t } = useI18n()
  const router = useRouter()
  const [screen, setScreen] = useState<'hub' | 'inspect' | 'repair'>(initialScreen)
  // Закрытые только что ремонтом: вычёркиваем сразу, не дожидаясь refresh с сервера,
  // чтобы их нельзя было выбрать для «повторного ремонта».
  const [locallyClosed, setLocallyClosed] = useState<Set<string>>(new Set())
  const openMarks = openMarksProp.filter((m) => !locallyClosed.has(m.id))

  const done = () => {
    setScreen('hub')
    router.refresh()
  }

  const repairDone = (closedMarkIds: string[]) => {
    setLocallyClosed((prev) => new Set([...prev, ...closedMarkIds]))
    done()
  }

  if (screen === 'inspect') {
    return (
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <InspectionWizard
          vehicleId={vehicleId}
          orgId={orgId}
          drivers={drivers}
          inspectorName={inspectorName}
          existingMarks={openMarks}
          aiEnabled={aiEnabled}
          onCancel={() => setScreen('hub')}
          onDone={done}
        />
      </div>
    )
  }

  if (screen === 'repair') {
    return (
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <RepairWizard
          vehicleId={vehicleId}
          openMarks={openMarks}
          onCancel={() => setScreen('hub')}
          onDone={repairDone}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <DamageMarksEditor marks={openMarks} readonly withList={false} />
        <div className="mb-2 mt-2 flex items-center justify-between text-sm text-muted-foreground">
          <span>{t('dmgOpenDamages')}</span>
          <span>{openMarks.length}</span>
        </div>
        <MarksList marks={openMarks} readonly />
        <div className="mt-3 flex flex-col gap-2 sm:flex-row">
          <button
            type="button"
            onClick={() => setScreen('inspect')}
            className="flex-1 rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-accent-foreground"
          >
            ＋ {t('dmgAddDamages')}
          </button>
          <button
            type="button"
            onClick={() => setScreen('repair')}
            disabled={openMarks.length === 0}
            className="flex-1 rounded-md border border-border px-4 py-2.5 text-sm font-medium disabled:opacity-45"
          >
            <AppIcon name="wrench" className="inline size-4 -translate-y-px" /> {t('dmgBodyRepair')}
          </button>
        </div>
      </div>

      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold">{t('dmgHistory')}</h2>
        {history.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">—</p>
        ) : (
          history.map((h) =>
            h.kind === 'inspection' ? (
              <InspectionCard key={`i-${h.inspection.id}`} inspection={h.inspection} vehicleId={vehicleId} />
            ) : (
              <RepairCard key={`r-${h.repair.id}`} repair={h.repair} vehicleId={vehicleId} />
            ),
          )
        )}
      </div>
    </div>
  )
}

function markLine(
  t: (key: string) => string,
  mark: HubMark,
  num: number,
  extra?: React.ReactNode,
) {
  return (
    <div key={mark.id} className="flex items-center gap-2.5 border-b border-border py-1.5 text-sm">
      <span
        className="inline-flex h-[20px] w-[20px] shrink-0 items-center justify-center rounded-full text-[11px] font-bold text-white"
        style={{ backgroundColor: typeColor(mark.damageType) }}
      >
        {num}
      </span>
      <span>{mark.damageType ? t(DAMAGE_TYPE_LABEL_KEYS[mark.damageType]) : mark.label}</span>
      <span className="text-muted-foreground">
        · {zoneLabelKey(mark.view, mark.zoneId) ? t(zoneLabelKey(mark.view, mark.zoneId)!) : mark.label} · {t(VIEW_LABEL_KEYS[mark.view])}
      </span>
      {mark.photoUrl && (
        <a
          href={mark.photoUrl}
          target="_blank"
          rel="noopener"
          onClick={(e) => e.stopPropagation()}
          className="text-xs"
          aria-label={t('dmgPhoto')}
        >
          <AppIcon name="camera" className="size-4" />
        </a>
      )}
      {extra}
    </div>
  )
}

function InspectionCard({ inspection, vehicleId }: { inspection: HubInspection; vehicleId: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  const roleLabel: Record<SignatureRole, string> = {
    driver: t('roleDriver'),
    inspector: t('roleInspector'),
    witness: t('roleWitness'),
  }
  return (
    <div className="mb-2 rounded-xl border border-border px-3 py-2.5">
      <div role="button" tabIndex={0} onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(!open) } }} className="w-full cursor-pointer text-left">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span><AppIcon name="inspection" className="inline size-4 -translate-y-px" /> {t('dmgInspectionSession')} · {inspection.marks.length}</span>
          <span className="flex items-center gap-2 text-muted-foreground">
            <ReportLink vehicleId={vehicleId} sessionId={inspection.id} />
            {inspection.dateStr}
          </span>
        </div>
        <div className="mt-0.5 text-xs text-muted-foreground">
          {t('dmgStepCulprit')}: {inspection.culpritName ?? t('dmgCulpritUnknown')} ·{' '}
          {t('dmgStepEstimate')}: {inspection.estimate != null ? `${inspection.estimate} €` : '—'}
        </div>
      </div>
      {open && (
        <div className="mt-2 border-t border-border pt-2">
          {inspection.marks.map((m, i) => markLine(t, m, i + 1))}
          {inspection.culpritNote && (
            <p className="mt-1.5 text-sm">
              <b>{t('comment')}:</b> {inspection.culpritNote}
              {inspection.culpritNoteTr && (
                <span className="block text-xs italic text-muted-foreground">
                  {t('dmgTranslated')}: {inspection.culpritNoteTr}
                </span>
              )}
            </p>
          )}
          {inspection.estimateNote && (
            <p className="mt-1 text-sm">
              <b>{t('dmgStepEstimate')}:</b> {inspection.estimateNote}
              {inspection.estimateNoteTr && (
                <span className="block text-xs italic text-muted-foreground">
                  {t('dmgTranslated')}: {inspection.estimateNoteTr}
                </span>
              )}
            </p>
          )}
          <p className="mt-1.5 text-sm font-medium">{t('dmgStepSignatures')}:</p>
          {inspection.signatures.map((s) => (
            <div key={s.role} className="mt-1 flex items-center gap-2 text-sm">
              <span>
                {roleLabel[s.role]} — {s.name}
              </span>
              {s.url && (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={s.url} alt="" className="h-10 rounded-md border border-border bg-white" />
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function RepairCard({ repair, vehicleId }: { repair: HubRepair; vehicleId: string }) {
  const { t } = useI18n()
  const [open, setOpen] = useState(false)
  return (
    <div className="mb-2 rounded-xl border border-border px-3 py-2.5">
      <div role="button" tabIndex={0} onClick={() => setOpen(!open)} onKeyDown={(e) => { if (e.key === "Enter" || e.key === " ") { e.preventDefault(); setOpen(!open) } }} className="w-full cursor-pointer text-left">
        <div className="flex items-center justify-between gap-2 text-sm">
          <span>
            <AppIcon name="wrench" className="inline size-4 -translate-y-px" /> {t('dmgBodyRepair')} · {repair.items.length} {t('dmgClosedCount')}
            {repair.actualCost != null && <span className="text-muted-foreground"> · {repair.actualCost} €</span>}
          </span>
          <span className="flex items-center gap-2 text-muted-foreground">
            <ReportLink vehicleId={vehicleId} sessionId={repair.id} />
            {repair.dateStr}
          </span>
        </div>
      </div>
      {open && (
        <div className="mt-2 border-t border-border pt-2">
          {repair.items.map((it, i) =>
            markLine(
              t,
              it.mark,
              i + 1,
              <span className="ml-auto rounded-md bg-success/10 px-1.5 py-0.5 text-xs text-success">
                {t(it.resolution === 'repaired' ? 'resolutionRepaired' : 'resolutionReplaced')}
              </span>,
            ),
          )}
          {repair.actualCost != null && (
            <p className="mt-1.5 text-sm">
              <b>{t('dmgActualCostLabel')}:</b> {repair.actualCost} €
            </p>
          )}
          {repair.note && (
            <p className="mt-1.5 text-sm">
              <b>{t('comment')}:</b> {repair.note}
              {repair.noteTr && (
                <span className="block text-xs italic text-muted-foreground">
                  {t('dmgTranslated')}: {repair.noteTr}
                </span>
              )}
            </p>
          )}
        </div>
      )}
    </div>
  )
}
