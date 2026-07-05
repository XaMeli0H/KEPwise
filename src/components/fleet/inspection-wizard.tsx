'use client'

// Мастер сессии осмотра: схема → виновник → подписи → оценка → submit.
// Черновик живёт в состоянии компонента, на сервер уходит одним действием.

import { useState, useTransition } from 'react'
import type {
  DamageMark,
  SignatureInput,
  SignatureRole,
} from '@/types/vehicle-inspection'
import { submitVehicleInspection } from '@/lib/actions/vehicle-inspection-actions'
import { uploadDamagePhoto } from '@/lib/fleet/photo-upload'
import { useI18n } from '@/lib/i18n/context'
import { DamageMarksEditor, type PhotoStatus } from '@/components/fleet/van-damage-inspector'
import { AiPhotoSuggest, type SketchPickFn } from '@/components/fleet/ai-photo-suggest'
import { SignaturePad } from '@/components/fleet/signature-pad'

export interface DriverOption {
  id: string
  full_name: string
}

interface InspectionWizardProps {
  vehicleId: string
  orgId: string
  drivers: DriverOption[]
  inspectorName: string
  /** Уже открытые повреждения: видны серыми, не редактируются (только ремонт). */
  existingMarks?: DamageMark[]
  /** Vision-анализ фото доступен (настроен ключ Anthropic). */
  aiEnabled?: boolean
  onCancel: () => void
  onDone: () => void
}

export function InspectionWizard({
  vehicleId,
  orgId,
  drivers,
  inspectorName,
  existingMarks = [],
  aiEnabled = false,
  onCancel,
  onDone,
}: InspectionWizardProps) {
  const { t } = useI18n()
  const [step, setStep] = useState(1)
  const [marks, setMarks] = useState<DamageMark[]>([])
  const [culpritId, setCulpritId] = useState<string>('')
  const [culpritNote, setCulpritNote] = useState('')
  const [driverName, setDriverName] = useState('')
  const [witnessName, setWitnessName] = useState('')
  const [sigs, setSigs] = useState<Partial<Record<SignatureRole, string>>>({})
  const [estimate, setEstimate] = useState('')
  const [estimateNote, setEstimateNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [photoPreviews, setPhotoPreviews] = useState<Record<number, string>>({})
  const [photoStatuses, setPhotoStatuses] = useState<Record<number, PhotoStatus>>({})
  // Непринятые предложения ИИ — «призраки» на эскизе
  const [aiPreview, setAiPreview] = useState<DamageMark[]>([])
  // Режим ✎ «указать точно»: клик по схеме уточняет позицию предложения
  const [aiPick, setAiPick] = useState<SketchPickFn | null>(null)
  const [isPending, startTransition] = useTransition()

  async function addPhoto(index: number, file: File) {
    setError(null)
    setPhotoStatuses((prev) => ({ ...prev, [index]: 'uploading' }))
    try {
      const path = await uploadDamagePhoto(orgId, file)
      setMarks((prev) => prev.map((m, i) => (i === index ? { ...m, photoUrl: path } : m)))
      setPhotoPreviews((prev) => ({ ...prev, [index]: URL.createObjectURL(file) }))
      setPhotoStatuses((prev) => ({ ...prev, [index]: 'done' }))
    } catch {
      setPhotoStatuses((prev) => ({ ...prev, [index]: 'error' }))
      setError(t('saveFailed'))
    }
  }

  /** Принятые ИИ-предложения: метки в конец списка, всем — одно фото-превью. */
  function acceptAiMarks(newMarks: DamageMark[], previewUrl: string) {
    const base = marks.length
    setMarks((prev) => [...prev, ...newMarks])
    setPhotoPreviews((prev) => {
      const next = { ...prev }
      newMarks.forEach((_, j) => {
        next[base + j] = previewUrl
      })
      return next
    })
    setPhotoStatuses((prev) => {
      const next = { ...prev }
      newMarks.forEach((_, j) => {
        next[base + j] = 'done'
      })
      return next
    })
  }

  const culpritDriver = drivers.find((d) => d.id === culpritId) ?? null
  const effectiveDriverName = culpritDriver?.full_name ?? driverName.trim()
  const requiredSigned = Boolean(sigs.driver && sigs.inspector && effectiveDriverName)

  function submit() {
    setError(null)
    const signatures: SignatureInput[] = []
    if (sigs.driver) signatures.push({ role: 'driver', name: effectiveDriverName, dataUrl: sigs.driver })
    if (sigs.inspector) signatures.push({ role: 'inspector', name: inspectorName, dataUrl: sigs.inspector })
    if (sigs.witness && witnessName.trim()) {
      signatures.push({ role: 'witness', name: witnessName.trim(), dataUrl: sigs.witness })
    }
    startTransition(async () => {
      const result = await submitVehicleInspection(vehicleId, {
        marks,
        culpritEmployeeId: culpritId || null,
        culpritNote: culpritNote.trim() || null,
        signatures,
        repairCostEstimate: estimate === '' ? null : Number(estimate),
        estimateNote: estimateNote.trim() || null,
      })
      if (result.success) onDone()
      else setError(result.error ?? t('inspectionSaveError'))
    })
  }

  const stepBar = (
    <div className="mb-3 flex gap-1" aria-hidden>
      {[1, 2, 3, 4].map((i) => (
        <span key={i} className={`h-1 flex-1 rounded-full ${step >= i ? 'bg-foreground' : 'bg-border'}`} />
      ))}
    </div>
  )

  const navBtn = 'rounded-md px-4 py-2 text-sm font-medium'

  return (
    <div>
      {stepBar}

      {step === 1 && (
        <>
          <DamageMarksEditor
            marks={marks}
            onChange={setMarks}
            existingMarks={existingMarks}
            onAddPhoto={addPhoto}
            photoPreviews={photoPreviews}
            photoStatuses={photoStatuses}
            previewMarks={aiPreview}
            onPickPoint={aiPick}
          />
          {aiEnabled && (
            <AiPhotoSuggest
              orgId={orgId}
              onAccept={acceptAiMarks}
              onPreview={setAiPreview}
              onPickModeChange={(fn) => setAiPick(() => fn)}
            />
          )}
          {error && <p className="mt-2 text-sm text-danger">{error}</p>}
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={onCancel} className={`${navBtn} flex-1 border border-border`}>
              {t('cancel')}
            </button>
            <button
              type="button"
              onClick={() => setStep(2)}
              disabled={marks.length === 0}
              className={`${navBtn} flex-1 bg-accent text-accent-foreground disabled:opacity-50`}
            >
              {t('dmgStepCulprit')} →
            </button>
          </div>
        </>
      )}

      {step === 2 && (
        <>
          <h3 className="mb-2 text-sm font-semibold">{t('dmgStepCulprit')}</h3>
          <label className="mb-1 block text-sm text-muted-foreground">{t('dmgCulpritWho')}</label>
          <select
            value={culpritId}
            onChange={(e) => setCulpritId(e.target.value)}
            className="mb-3 w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
          >
            <option value="">{t('dmgCulpritUnknown')}</option>
            {drivers.map((d) => (
              <option key={d.id} value={d.id}>
                {d.full_name}
              </option>
            ))}
          </select>
          <label className="mb-1 block text-sm text-muted-foreground">{t('comment')}</label>
          <textarea
            value={culpritNote}
            onChange={(e) => setCulpritNote(e.target.value)}
            rows={2}
            placeholder={t('dmgCulpritNotePh')}
            className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
          />
          <div className="mt-3 flex gap-2">
            <button type="button" onClick={() => setStep(1)} className={`${navBtn} flex-1 border border-border`}>
              ← {t('back')}
            </button>
            <button type="button" onClick={() => setStep(3)} className={`${navBtn} flex-1 bg-accent text-accent-foreground`}>
              {t('dmgStepSignatures')} →
            </button>
          </div>
        </>
      )}

      {step === 3 && (
        <>
          <h3 className="mb-1 text-sm font-semibold">{t('dmgStepSignatures')}</h3>
          <p className="mb-3 text-sm text-muted-foreground">{t('dmgSignHint')}</p>

          <div className="mb-1 flex items-center justify-between text-sm">
            <b>
              {t('roleDriver')}
              {culpritDriver ? `: ${culpritDriver.full_name}` : ''}
            </b>
            {sigs.driver && <span className="text-xs font-semibold text-success">✓ {t('dmgSigned')}</span>}
          </div>
          {!culpritDriver && (
            <input
              type="text"
              value={driverName}
              onChange={(e) => setDriverName(e.target.value)}
              placeholder={t('dmgDriverNamePh')}
              className="mb-2 w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
            />
          )}
          <SignaturePad value={sigs.driver ?? null} onChange={(v) => setSigs((s) => ({ ...s, driver: v ?? undefined }))} />

          <div className="mb-1 mt-4 flex items-center justify-between text-sm">
            <b>
              {t('roleInspector')}: {inspectorName}
            </b>
            {sigs.inspector && <span className="text-xs font-semibold text-success">✓ {t('dmgSigned')}</span>}
          </div>
          <SignaturePad value={sigs.inspector ?? null} onChange={(v) => setSigs((s) => ({ ...s, inspector: v ?? undefined }))} />

          <div className="mb-1 mt-4 flex items-center justify-between text-sm">
            <b>{t('roleWitness')}</b>
            {sigs.witness && <span className="text-xs font-semibold text-success">✓ {t('dmgSigned')}</span>}
          </div>
          <input
            type="text"
            value={witnessName}
            onChange={(e) => setWitnessName(e.target.value)}
            placeholder={t('dmgWitnessNamePh')}
            className="mb-2 w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
          />
          <SignaturePad value={sigs.witness ?? null} onChange={(v) => setSigs((s) => ({ ...s, witness: v ?? undefined }))} />

          <div className="mt-4 flex gap-2">
            <button type="button" onClick={() => setStep(2)} className={`${navBtn} flex-1 border border-border`}>
              ← {t('back')}
            </button>
            <button
              type="button"
              onClick={() => setStep(4)}
              disabled={!requiredSigned}
              className={`${navBtn} flex-1 bg-accent text-accent-foreground disabled:opacity-50`}
            >
              {t('dmgStepEstimate')} →
            </button>
          </div>
        </>
      )}

      {step === 4 && (
        <>
          <h3 className="mb-2 text-sm font-semibold">{t('dmgStepEstimate')}</h3>
          <label className="mb-1 block text-sm text-muted-foreground">{t('dmgEstimateLabel')}</label>
          <input
            type="number"
            min={0}
            step={10}
            value={estimate}
            onChange={(e) => setEstimate(e.target.value)}
            placeholder="0"
            className="mb-3 w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
          />
          <label className="mb-1 block text-sm text-muted-foreground">{t('comment')}</label>
          <textarea
            value={estimateNote}
            onChange={(e) => setEstimateNote(e.target.value)}
            rows={2}
            className="mb-3 w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
          />
          <div className="mb-2 text-sm text-muted-foreground">
            {t('damagesMarked')}: <b className="text-foreground">{marks.length}</b> ·{' '}
            {t('dmgStepCulprit')}: <b className="text-foreground">{culpritDriver?.full_name ?? t('dmgCulpritUnknown')}</b>
          </div>
          {error && <p className="mb-2 text-sm text-danger">{error}</p>}
          <div className="flex gap-2">
            <button type="button" onClick={() => setStep(3)} className={`${navBtn} flex-1 border border-border`}>
              ← {t('back')}
            </button>
            <button
              type="button"
              onClick={submit}
              disabled={isPending}
              className={`${navBtn} flex-1 bg-accent text-accent-foreground disabled:opacity-60`}
            >
              {isPending ? t('inspectionSaving') : `${t('dmgFinish')} ✓`}
            </button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">{t('dmgFinishNote')}</p>
        </>
      )}
    </div>
  )
}
