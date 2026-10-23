'use client'

// Хаб повреждений машины: текущее состояние (открытые метки, read-only),
// мастера осмотра/ремонта, история сессий (доказательная база).

import { useBackdropDismiss } from '@/lib/hooks/use-backdrop-dismiss'
import { useState, useTransition } from 'react'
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
import { CulpritPicker } from '@/components/fleet/culprit-picker'
import { RepairWizard } from '@/components/fleet/repair-wizard'
import { SignaturePad } from '@/components/fleet/signature-pad'
import type { DamageFault } from '@/lib/actions/vehicle-inspection-actions'
import { completeVehicleDamageInspection } from '@/lib/actions/vehicle-inspection-actions'

/** Метка из БД (с id) для хаба/ремонта. */
export interface HubMark extends DamageMark {
  id: string
}

export interface HubSignature {
  role: SignatureRole
  name: string
  /** employees.id подписанта роли driver — подставляется виновником по умолчанию при дозаполнении. */
  employeeId: string | null
  /** Подписанный (signed) URL картинки, может истечь — история всё равно читаема. */
  url: string | null
}

export interface HubInspection {
  id: string
  dateStr: string
  culpritName: string | null
  /** Ответственный — тот, кто провёл осмотр (решение владельца 05.10); пусто — запись удалена. */
  responsibleName?: string | null
  /** Чья вина (144); 'unknown' у всех записей до 14.09 — и это честно. */
  fault?: DamageFault
  otherParty?: { name: string; plate: string; insurer: string } | null
  culpritNote: string | null
  /** Машинный перевод заметки на язык зрителя (оригинал — первичен). */
  culpritNoteTr?: string | null
  estimate: number | null
  estimateNote: string | null
  estimateNoteTr?: string | null
  marks: HubMark[]
  signatures: HubSignature[]
  /** Осмотр без подписи проверяющего (зафиксирован мастером замены авто) — можно дозаполнить. */
  needsCompletion: boolean
  /**
   * Снимок открытых отметок, перенесённый передачей из связанной фирмы (237): не осмотр —
   * ни вины, ни оценки, ни подписей; `fromName` — фирма-отправитель (null — журнал не виден).
   */
  carried?: { fromName: string | null } | null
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
  const backdrop = useBackdropDismiss(() => setOpen(false))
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
          <div className="fixed inset-0 h-[100dvh] z-[100] flex flex-col bg-black/60" {...backdrop}>
            <div
              className="mx-auto flex h-full w-full max-w-3xl flex-col overflow-hidden bg-white sm:my-4 sm:h-[calc(100%-2rem)] sm:rounded-2xl"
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
  /** Госномер — рисуется на табличках схемы (23.10). */
  plateNumber?: string | null
  openMarks: HubMark[]
  history: HubHistoryEntry[]
  drivers: DriverOption[]
  /** Текущий водитель машины — подставляется виновником по умолчанию (можно сменить). */
  currentDriverId?: string | null
  inspectorName: string
  /** Vision-анализ фото доступен (настроен ключ Anthropic). */
  aiEnabled?: boolean
  /**
   * ДТП, из карточки которого пришли (`?accident=` на экране повреждений):
   * акт привязывается к нему, а после фиксации человек возвращается туда же —
   * отметка повреждений это шаг ДТП, а не отдельное дело.
   */
  accidentId?: string | null
  /**
   * ДТП, последствия которого чинят (`?repair=` на экране повреждений). Отдельно
   * от `accidentId`: там акт ПРИВЯЗЫВАЕТСЯ к ДТП, здесь ничего не привязывается —
   * ремонт закрывает уже привязанные отметки, а ДТП нужно только чтобы вернуть
   * человека туда, откуда он пришёл.
   */
  repairAccidentId?: string | null
  /** Отметки этого ДТП — приходят в мастер ремонта уже отмеченными. */
  preselectMarkIds?: string[]
  /** Стартовый экран: 'inspect' — сразу мастер осмотра (переход из пикера автопарка). */
  initialScreen?: 'hub' | 'inspect' | 'repair'
  /**
   * Только просмотр (решение владельца 28.09): акты и их PDF видны, а внести
   * повреждения, завести ремонт и дозаполнить акт — нет. Сервер откажет и сам,
   * но кнопка, которая ведёт к отказу после подписей, хуже её отсутствия.
   */
  readOnly?: boolean
  /**
   * Почему только просмотр (R3, /qa 28.09): `subscription` — право «изменять» у
   * человека есть, закрыла запись подписка «только чтение». Совет «нужно право
   * изменять» тогда посылал бы его к админу за правом, которое у него уже есть.
   */
  readOnlyReason?: 'rights' | 'subscription'
}

export function DamageHub({ vehicleId, orgId, plateNumber = null, openMarks: openMarksProp, history, drivers, currentDriverId, inspectorName, aiEnabled = false, accidentId = null, repairAccidentId = null, preselectMarkIds, initialScreen = 'hub', readOnly = false, readOnlyReason = 'rights' }: DamageHubProps) {
  const { t } = useI18n()
  const router = useRouter()
  const [screen, setScreen] = useState<'hub' | 'inspect' | 'repair'>(readOnly ? 'hub' : initialScreen)
  // Закрытые только что ремонтом: вычёркиваем сразу, не дожидаясь refresh с сервера,
  // чтобы их нельзя было выбрать для «повторного ремонта».
  const [locallyClosed, setLocallyClosed] = useState<Set<string>>(new Set())
  const openMarks = openMarksProp.filter((m) => !locallyClosed.has(m.id))

  const done = () => {
    setScreen('hub')
    router.refresh()
  }

  /** Осмотр зафиксирован: из ДТП — обратно в ДТП, иначе остаёмся в хабе машины. */
  const inspectionDone = () => {
    if (accidentId) {
      router.push(`/incidents/accidents/${accidentId}?step=damage`)
      router.refresh()
      return
    }
    done()
  }

  /** Ремонт заведён: из ДТП — обратно в ДТП, иначе остаёмся в хабе машины. */
  const repairDone = (closedMarkIds: string[]) => {
    setLocallyClosed((prev) => new Set([...prev, ...closedMarkIds]))
    if (repairAccidentId) {
      router.push(`/incidents/accidents/${repairAccidentId}?step=damage`)
      router.refresh()
      return
    }
    done()
  }

  if (screen === 'inspect') {
    return (
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <InspectionWizard
          plateNumber={plateNumber}
          vehicleId={vehicleId}
          orgId={orgId}
          drivers={drivers}
          defaultCulpritId={currentDriverId ?? undefined}
          inspectorName={inspectorName}
          existingMarks={openMarks}
          aiEnabled={aiEnabled}
          accidentId={accidentId}
          onCancel={() => setScreen('hub')}
          onDone={inspectionDone}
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
          preselectMarkIds={preselectMarkIds}
          onCancel={() => setScreen('hub')}
          onDone={repairDone}
        />
      </div>
    )
  }

  return (
    <div className="space-y-4">
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <DamageMarksEditor marks={openMarks} readonly withList={false} plateNumber={plateNumber} />
        <div className="mb-2 mt-2 flex items-center justify-between text-sm text-muted-foreground">
          <span>{t('dmgOpenDamages')}</span>
          <span>{openMarks.length}</span>
        </div>
        <MarksList marks={openMarks} readonly />
        {readOnly ? (
          <p className="mt-3 text-xs text-muted-foreground">
            {t(readOnlyReason === 'subscription' ? 'dmgReadOnlySubscription' : 'dmgViewOnlyHint')}
          </p>
        ) : (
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
        )}
      </div>

      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <h2 className="mb-2 text-sm font-semibold">{t('dmgHistory')}</h2>
        {history.length === 0 ? (
          <p className="py-2 text-sm text-muted-foreground">{t('historyNone')}</p>
        ) : (
          history.map((h) =>
            h.kind === 'inspection' ? (
              <InspectionCard key={`i-${h.inspection.id}`} inspection={h.inspection} vehicleId={vehicleId} drivers={drivers} inspectorName={inspectorName} readOnly={readOnly} />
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

function InspectionCard({
  inspection,
  vehicleId,
  drivers,
  inspectorName,
  readOnly = false,
}: {
  inspection: HubInspection
  vehicleId: string
  drivers: DriverOption[]
  inspectorName: string
  readOnly?: boolean
}) {
  const { t, tf } = useI18n()
  const [open, setOpen] = useState(false)
  const [completing, setCompleting] = useState(false)
  // Снимок передачи из связанной фирмы (237): не акт — без вины, оценки, подписей и PDF.
  const carried = inspection.carried ?? null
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
            {!carried && <ReportLink vehicleId={vehicleId} sessionId={inspection.id} />}
            {inspection.dateStr}
          </span>
        </div>
        {carried ? (
          <p className="mt-0.5 text-xs text-muted-foreground">
            <AppIcon name="swap" className="inline size-3 -translate-y-px" />{' '}
            {carried.fromName ? tf('lnkDmgCarried', { name: carried.fromName }) : t('lnkDmgCarriedUnknown')}
          </p>
        ) : (
        <div className="mt-0.5 flex items-center gap-1.5 text-xs text-muted-foreground">
          <span>
            {/* Сначала чья вина: от неё зависит, с кого взыскивать. */}
            {t('dmgFault')}:{' '}
            {t(
              inspection.fault === 'ours'
                ? 'dmgFaultOurs'
                : inspection.fault === 'third_party'
                  ? 'dmgFaultThird'
                  : 'dmgFaultUnknown',
            )}
            {inspection.fault === 'third_party' && inspection.otherParty
              ? ` · ${[inspection.otherParty.name, inspection.otherParty.plate, inspection.otherParty.insurer].filter(Boolean).join(' · ')}`
              : ''}
            {inspection.fault !== 'third_party' &&
              ` · ${t('dmgStepCulprit')}: ${inspection.culpritName ?? t('dmgCulpritUnknown')}`}{' '}
            ·{' '}
            {t('dmgStepEstimate')}: {inspection.estimate != null ? `${inspection.estimate} €` : '—'}
          </span>
          {inspection.needsCompletion && (
            <span className="rounded-full bg-amber-100 px-1.5 py-0.5 text-[11px] font-medium text-amber-700 dark:bg-amber-500/20 dark:text-amber-300">
              {t('dmgIncompleteBadge')}
            </span>
          )}
        </div>
        )}
        {!carried && (
          <p className="mt-0.5 text-[11px] text-muted-foreground/80">
            <AppIcon name="user" className="inline size-3 -translate-y-px" /> {t('authorResponsible')}: {inspection.responsibleName || '—'}
          </p>
        )}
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
          {carried && <p className="mt-1.5 text-xs text-muted-foreground">{t('lnkDmgCarriedHint')}</p>}
          {!carried && <p className="mt-1.5 text-sm font-medium">{t('dmgStepSignatures')}:</p>}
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
          {inspection.needsCompletion && !completing && !readOnly && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                setCompleting(true)
              }}
              className="mt-3 w-full rounded-md border border-dashed border-accent px-3 py-2 text-sm font-medium text-accent"
            >
              ✎ {t('dmgCompleteAction')}
            </button>
          )}
          {completing && (
            <CompleteInspectionForm
              inspectionId={inspection.id}
              drivers={drivers}
              defaultCulpritId={inspection.signatures.find((s) => s.role === 'driver')?.employeeId ?? undefined}
              inspectorName={inspectorName}
              onCancel={() => setCompleting(false)}
              onDone={() => setCompleting(false)}
            />
          )}
        </div>
      )}
    </div>
  )
}

function CompleteInspectionForm({
  inspectionId,
  drivers,
  defaultCulpritId,
  inspectorName,
  onCancel,
  onDone,
}: {
  inspectionId: string
  drivers: DriverOption[]
  defaultCulpritId?: string
  inspectorName: string
  onCancel: () => void
  onDone: () => void
}) {
  const { t } = useI18n()
  const router = useRouter()
  const [culpritId, setCulpritId] = useState(defaultCulpritId ?? '')
  // Чья вина (144). До этого «в нашего въехали» приходилось записывать как
  // «виновник неизвестен» — тем же, чем «не разобрались».
  const [fault, setFault] = useState<DamageFault>('unknown')
  const [otherName, setOtherName] = useState('')
  const [otherPlate, setOtherPlate] = useState('')
  const [otherInsurer, setOtherInsurer] = useState('')
  const [culpritNote, setCulpritNote] = useState('')
  const [estimate, setEstimate] = useState('')
  const [estimateNote, setEstimateNote] = useState('')
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [isPending, startTransition] = useTransition()

  const canSubmit = Boolean(signatureDataUrl)

  function submit() {
    if (!canSubmit || !signatureDataUrl) return
    setError(null)
    startTransition(async () => {
      const result = await completeVehicleDamageInspection(inspectionId, {
        fault,
        otherParty:
          fault === 'third_party'
            ? { name: otherName.trim(), plate: otherPlate.trim(), insurer: otherInsurer.trim() }
            : undefined,
        culpritEmployeeId: culpritId || null,
        culpritNote: culpritNote.trim() || null,
        repairCostEstimate: estimate === '' ? null : Number(estimate),
        estimateNote: estimateNote.trim() || null,
        signature: { name: inspectorName, dataUrl: signatureDataUrl },
      })
      if (result.success) {
        onDone()
        router.refresh()
      } else {
        setError(t('handoverSaveError'))
      }
    })
  }

  const inputCls = 'w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm'

  return (
    <div className="mt-3 rounded-xl border border-border p-3">
      <p className="mb-3 text-xs text-muted-foreground">{t('dmgCompleteHint')}</p>

      {/* Сначала чья вина, и только потом кто именно: при чужой вине наш
          водитель — участник, а не виновник, и спрашивать его незачем. */}
      <label className="mb-1 block text-sm text-muted-foreground">{t('dmgFault')}</label>
      <div className="mb-3 flex flex-wrap gap-1.5">
        {(['ours', 'third_party', 'unknown'] as DamageFault[]).map((f) => (
          <button
            key={f}
            type="button"
            onClick={() => setFault(f)}
            className={`min-h-9 rounded-full border px-3 text-sm ${
              fault === f ? 'border-accent bg-accent/15 text-accent' : 'border-border text-muted-foreground'
            }`}
          >
            {t(f === 'ours' ? 'dmgFaultOurs' : f === 'third_party' ? 'dmgFaultThird' : 'dmgFaultUnknown')}
          </button>
        ))}
      </div>

      {fault === 'ours' && (
        <>
          <label className="mb-1 block text-sm text-muted-foreground">{t('dmgCulpritWho')}</label>
          <CulpritPicker drivers={drivers} value={culpritId} onChange={setCulpritId} className="mb-3" />
        </>
      )}

      {fault === 'third_party' && (
        <div className="mb-3 space-y-2">
          <p className="text-xs text-muted-foreground">{t('dmgFaultThirdHint')}</p>
          <input value={otherName} onChange={(e) => setOtherName(e.target.value)} placeholder={t('dmgOtherParty')} className={inputCls} />
          <input value={otherPlate} onChange={(e) => setOtherPlate(e.target.value)} placeholder={t('dmgOtherPlate')} className={inputCls} />
          <input value={otherInsurer} onChange={(e) => setOtherInsurer(e.target.value)} placeholder={t('dmgOtherInsurer')} className={inputCls} />
        </div>
      )}
      <label className="mb-1 block text-sm text-muted-foreground">{t('comment')}</label>
      <textarea
        value={culpritNote}
        onChange={(e) => setCulpritNote(e.target.value)}
        rows={2}
        placeholder={t('dmgCulpritNotePh')}
        className={`${inputCls} mb-3`}
      />

      <label className="mb-1 block text-sm text-muted-foreground">{t('dmgEstimateLabel')}</label>
      <input
        type="number"
        min={0}
        step={10}
        value={estimate}
        onChange={(e) => setEstimate(e.target.value)}
        placeholder="0"
        className={`${inputCls} mb-3`}
      />
      <label className="mb-1 block text-sm text-muted-foreground">{t('comment')}</label>
      <textarea
        value={estimateNote}
        onChange={(e) => setEstimateNote(e.target.value)}
        rows={2}
        className={`${inputCls} mb-3`}
      />

      <div className="mb-1 flex items-center justify-between text-sm">
        <b>
          {t('roleInspector')}: {inspectorName}
        </b>
        {signatureDataUrl && <span className="text-xs font-semibold text-success">✓ {t('dmgSigned')}</span>}
      </div>
      <SignaturePad value={signatureDataUrl} onChange={setSignatureDataUrl} />

      {error && <p className="mt-2 text-sm text-danger">{error}</p>}

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 rounded-md border border-border px-4 py-2.5 text-sm font-medium">
          {t('cancel')}
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={!canSubmit || isPending}
          className="flex-1 rounded-md bg-accent px-4 py-2.5 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {isPending ? t('handoverSaving') : `${t('dmgCompleteAction')} ✓`}
        </button>
      </div>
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
