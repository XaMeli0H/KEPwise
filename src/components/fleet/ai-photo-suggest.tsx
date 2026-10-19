'use client'

// Кнопка «Анализ фото ИИ» в шаге 1 мастера осмотра: до 3 фото → сжатие →
// параллельно загрузка в Storage и Vision-анализ → карточки-предложения.
// Предложения видны «призраками» на эскизе ДО принятия (onPreview), вердикт
// можно поправить (тип/вид/зона) прямо в карточке. Каждое действие человека
// (принял/поправил/отклонил) пишется в ai_feedback — материал обучения ИИ.
// Fail-soft: любая ошибка/лимит не мешает ручной разметке.

import { AppIcon } from "@/components/ui/app-icon";
import { useEffect, useState } from 'react'
import type { DamageMark, DamageType, VehicleView } from '@/types/vehicle-inspection'
import type { AiMarkSuggestion } from '@/lib/ai/damage-vision-normalize'
import { zoneBBox } from '@/lib/ai/damage-vision-normalize'
import { sketchForView } from '@/components/fleet/van-sketch/paths'
import { compressImage, uploadDamageBlob } from '@/lib/fleet/photo-upload'
import {
  DAMAGE_TYPE_LABEL_KEYS,
  VIEW_LABEL_KEYS,
} from '@/lib/fleet/damage-marks'
import { DAMAGE_TYPE_COLORS } from '@/components/fleet/van-damage-inspector'
import { logAiFeedback } from '@/lib/actions/ai-feedback'
import { useI18n } from '@/lib/i18n/context'
import { useAiConsent } from '@/components/ai/ai-consent-provider'

interface AiUsageInfo {
  count: number
  limit: number
  status: 'ok' | 'warning' | 'blocked'
}

export type SketchPickFn = (
  view: VehicleView,
  zoneId: string,
  labelKey: string,
  point: { x: number; y: number },
) => void

interface AiPhotoSuggestProps {
  orgId: string
  /** Принятые предложения (уже как DamageMark) + предпросмотр фото. */
  onAccept: (marks: DamageMark[], previewUrl: string) => void
  /** Непринятые предложения — «призраки» на эскизе (подписаны «ИИ»). */
  onPreview?: (marks: DamageMark[]) => void
  /** Режим ✎: отдаёт обработчик «клик по схеме = точная позиция» (или null). */
  onPickModeChange?: (fn: SketchPickFn | null) => void
}

type Phase = 'idle' | 'analyzing' | 'suggesting'

/** Предложение + снимок оригинала для обучающей обратной связи. */
type Sug = AiMarkSuggestion & { original: AiMarkSuggestion; edited: boolean }

const ALL_VIEWS: VehicleView[] = ['front', 'rear', 'left', 'right', 'top']
const ALL_TYPES = Object.keys(DAMAGE_TYPE_LABEL_KEYS) as DamageType[]

/** Общий предохранитель: сжатие+загрузка+анализ дольше 90с = ошибка, не вечный спиннер. */
const ANALYZE_TIMEOUT_MS = 90_000

function withTimeout<T>(p: Promise<T>, ms: number, label: string): Promise<T> {
  return Promise.race([
    p,
    new Promise<never>((_, reject) =>
      setTimeout(() => reject(new Error(`timeout:${label}`)), ms),
    ),
  ])
}

function zonesOf(view: VehicleView): { id: string; labelKey: string }[] {
  return sketchForView(view).data.panels.map((p) => ({ id: p.id, labelKey: p.labelKey }))
}

export function AiPhotoSuggest({
  orgId,
  onAccept,
  onPreview,
  onPickModeChange,
}: AiPhotoSuggestProps) {
  const { t } = useI18n()
  const { ensure, reask } = useAiConsent()
  const [phase, setPhase] = useState<Phase>('idle')
  const [suggestions, setSuggestions] = useState<Sug[]>([])
  const [editIdx, setEditIdx] = useState<number | null>(null)
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)

  function toMark(s: AiMarkSuggestion): DamageMark {
    return {
      view: s.view,
      zoneId: s.zoneId,
      label: t(s.labelKey),
      markKind: s.markKind,
      damageType: s.damageType,
      points: s.points,
      severity: s.severity,
      comment: null,
      photoUrl,
      source: 'ai',
    }
  }

  // «Призраки» на эскизе: все непринятые предложения
  useEffect(() => {
    onPreview?.(suggestions.map(toMark))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [suggestions, photoUrl])

  // Режим ✎: клик по схеме уточняет позицию редактируемого предложения
  useEffect(() => {
    if (editIdx == null) {
      onPickModeChange?.(null)
      return
    }
    const idx = editIdx
    onPickModeChange?.((view, zoneId, labelKey, point) => {
      setSuggestions((prev) =>
        prev.map((s, i) =>
          i === idx
            ? { ...s, view, zoneId, labelKey, markKind: 'point', points: [point], edited: true }
            : s,
        ),
      )
    })
    return () => onPickModeChange?.(null)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editIdx])

  if (hidden) return null

  async function analyze(files: File[], retried = false) {
    const file = files[0]
    setNotice(null)
    setWarning(null)
    // Согласие на ИИ (272) — до сжатия и загрузки: «Nicht jetzt» — ручная разметка как была.
    if (!(await ensure())) return
    setSuggestions([])
    setEditIdx(null)
    setPhase('analyzing')
    try {
      // До 3 фото одного повреждения: общий план (позиция) + крупные (детали)
      const blobs: Blob[] = []
      for (const f of files.slice(0, 3)) {
        blobs.push(await withTimeout(compressImage(f), 30_000, 'compress'))
      }
      const form = new FormData()
      for (const b of blobs) form.append('file', b, 'photo.jpg')

      const [path, res] = await withTimeout(
        Promise.all([
          // К меткам прикрепляется первое фото (обычно общий план)
          uploadDamageBlob(orgId, blobs[0]),
          fetch('/api/ai/damage-marks', {
            method: 'POST',
            body: form,
            signal: AbortSignal.timeout(ANALYZE_TIMEOUT_MS),
          }),
        ]),
        ANALYZE_TIMEOUT_MS,
        'analyze',
      )

      if (res.status === 503) {
        // Ключ не настроен / квота нечитаема — прячем фичу целиком
        setHidden(true)
        return
      }
      if (res.status === 429) {
        setPhase('idle')
        setNotice(t('aiLimitReached'))
        return
      }
      if (res.status === 403 && !retried) {
        // Согласие отозвано в другой вкладке: диалог снова, согласился — тот же анализ ещё раз.
        const data = (await res.json().catch(() => null)) as { error?: string } | null
        if (data?.error === 'aiConsentRequired') {
          setPhase('idle')
          if (await reask()) return analyze(files, true)
          return
        }
      }
      if (!res.ok) {
        setPhase('idle')
        setNotice(t('aiUnavailable'))
        return
      }

      const data: {
        marks: AiMarkSuggestion[]
        noDamageVisible: boolean
        usage?: AiUsageInfo
      } = await res.json()

      if (data.usage?.status === 'warning') {
        setWarning(
          t('aiLimitWarning')
            .replace('{count}', String(data.usage.count))
            .replace('{limit}', String(data.usage.limit)),
        )
      }

      if (!data.marks.length) {
        setPhase('idle')
        setNotice(t('aiNoDamageFound'))
        return
      }

      setPhotoUrl(path)
      setPreviewUrl(URL.createObjectURL(blobs[0]))
      setSuggestions(data.marks.map((m) => ({ ...m, original: m, edited: false })))
      setPhase('suggesting')
    } catch (e) {
      console.error('[ai-photo-suggest]', e) // диагностика: compress/upload/analyze
      setPhase('idle')
      // Файл нечитаем (обычно фото в iCloud, выбранное через «Медиа → Фото») —
      // просим сохранить локально. Иначе: сбой сжатия/HEIC — подсказываем формат.
      const unreadable = e instanceof DOMException && e.name === 'NotReadableError'
      const isCompress = e instanceof Error && e.message === 'timeout:compress'
      const isHeic = /hei[cf]/i.test(file.type) || /\.hei[cf]$/i.test(file.name)
      setNotice(
        t(
          unreadable
            ? 'aiPhotoUnreadable'
            : isCompress || isHeic
              ? 'aiPhotoFormatHint'
              : 'aiUnavailable',
        ),
      )
    }
  }

  /** Правка вердикта: смена вида/зоны переносит метку в центр новой зоны. */
  function edit(index: number, patch: Partial<Pick<Sug, 'damageType' | 'view' | 'zoneId'>>) {
    setSuggestions((prev) =>
      prev.map((s, i) => {
        if (i !== index) return s
        const view = patch.view ?? s.view
        // Смена вида — зона может не существовать на новом виде: берём первую
        const zones = zonesOf(view)
        const zoneId =
          patch.zoneId ?? (zones.some((z) => z.id === s.zoneId) ? s.zoneId : zones[0].id)
        const labelKey = zones.find((z) => z.id === zoneId)?.labelKey ?? s.labelKey
        const zoneChanged = view !== s.view || zoneId !== s.zoneId
        const box = zoneChanged ? zoneBBox(view, zoneId) : null
        return {
          ...s,
          ...patch,
          view,
          zoneId,
          labelKey,
          // Геометрию от ИИ сохраняем, только если зона не менялась
          markKind: zoneChanged ? 'point' : s.markKind,
          points:
            zoneChanged && box
              ? [{ x: (box.minX + box.maxX) / 2, y: (box.minY + box.maxY) / 2 }]
              : s.points,
          edited: true,
        }
      }),
    )
  }

  function finish(rest: Sug[]) {
    setSuggestions(rest)
    setEditIdx(null)
    if (rest.length === 0) setPhase('idle')
  }

  function accept(indices: number[]) {
    if (!previewUrl) return
    const chosen = indices.map((i) => suggestions[i])
    onAccept(chosen.map(toMark), previewUrl)
    for (const s of chosen) {
      // Обучающая история: что предложил ИИ и что в итоге принял человек
      void logAiFeedback({
        kind: 'damage_photo',
        action: s.edited ? 'edited' : 'accepted',
        suggestion: s.original,
        final: { view: s.view, zoneId: s.zoneId, damageType: s.damageType },
      })
    }
    finish(suggestions.filter((_, i) => !indices.includes(i)))
  }

  function dismiss(index: number) {
    const s = suggestions[index]
    void logAiFeedback({ kind: 'damage_photo', action: 'dismissed', suggestion: s.original })
    finish(suggestions.filter((_, i) => i !== index))
  }

  const selectCls =
    'min-h-9 rounded-lg border border-border bg-card px-2 text-xs min-w-0'

  return (
    <div className="mt-3 rounded-lg border border-border bg-card/50 p-3">
      {phase !== 'suggesting' && (
        <label
          className={
            'flex min-h-11 w-full cursor-pointer items-center justify-center gap-2 rounded-md border border-dashed border-border px-4 py-2.5 text-sm font-medium ' +
            (phase === 'analyzing' ? 'pointer-events-none opacity-60' : 'hover:bg-card')
          }
        >
          {phase === 'analyzing' ? (
            <span className="animate-pulse"><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t('aiAnalyzing')}</span>
          ) : (
            <><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t('aiPhotoAnalyze')}</>
          )}
          <input
            type="file"
            accept="image/*"
            multiple
            className="hidden"
            disabled={phase === 'analyzing'}
            onChange={(e) => {
              const files = Array.from(e.target.files ?? [])
              if (files.length) void analyze(files)
              e.target.value = ''
            }}
          />
        </label>
      )}

      {notice && <p className="mt-2 text-sm text-muted-foreground">{notice}</p>}
      {warning && <p className="mt-2 text-sm text-warning">{warning}</p>}

      {phase === 'suggesting' && (
        <div>
          <div className="mb-2 flex items-center justify-between">
            <h4 className="text-sm font-semibold"><AppIcon name="sparkles" className="inline size-4 -translate-y-px" /> {t('aiSuggestionsTitle')}</h4>
            {previewUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt="" className="h-9 w-9 rounded-md object-cover" />
            )}
          </div>
          {suggestions.map((s, i) => (
            <div key={i} className="border-b border-border py-2 text-sm">
              <div className="flex items-center gap-2.5">
                <span
                  className="h-2.5 w-2.5 shrink-0 rounded-full"
                  style={{ backgroundColor: DAMAGE_TYPE_COLORS[s.damageType] }}
                />
                <span className="min-w-0 flex-1">
                  {t(DAMAGE_TYPE_LABEL_KEYS[s.damageType])}
                  <span className="text-muted-foreground">
                    {' '}· {t(s.labelKey)} · {t(VIEW_LABEL_KEYS[s.view])}
                  </span>
                  {s.edited && (
                    <span className="ml-1.5 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs text-accent">
                      <AppIcon name="pencil" className="inline size-3.5 -translate-y-px" />
                    </span>
                  )}
                </span>
                <button
                  type="button"
                  onClick={() => setEditIdx(editIdx === i ? null : i)}
                  aria-label={t('aiEdit')}
                  className={
                    'rounded-md border border-border px-2 py-1.5 text-xs ' +
                    (editIdx === i ? 'bg-card font-semibold' : 'text-muted-foreground')
                  }
                >
                  <AppIcon name="pencil" className="size-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => accept([i])}
                  className="rounded-md bg-accent px-2.5 py-1.5 text-xs font-medium text-accent-foreground"
                >
                  ✓ {t('aiAccept')}
                </button>
                <button
                  type="button"
                  onClick={() => dismiss(i)}
                  aria-label={t('aiDismiss')}
                  className="p-1.5 text-muted-foreground hover:text-foreground"
                >
                  ✕
                </button>
              </div>

              {editIdx === i && (
                <p className="mt-1.5 text-xs text-accent">👉 {t('aiPickHint')}</p>
              )}
              {editIdx === i && (
                <div className="mt-2 flex flex-wrap items-center gap-2">
                  <select
                    value={s.damageType}
                    onChange={(e) => edit(i, { damageType: e.target.value as DamageType })}
                    className={selectCls}
                    aria-label={t('damagesLabel')}
                  >
                    {ALL_TYPES.map((dt) => (
                      <option key={dt} value={dt}>
                        {t(DAMAGE_TYPE_LABEL_KEYS[dt])}
                      </option>
                    ))}
                  </select>
                  <select
                    value={s.view}
                    onChange={(e) => edit(i, { view: e.target.value as VehicleView })}
                    className={selectCls}
                    aria-label={t('vanDiagram')}
                  >
                    {ALL_VIEWS.map((v) => (
                      <option key={v} value={v}>
                        {t(VIEW_LABEL_KEYS[v])}
                      </option>
                    ))}
                  </select>
                  <select
                    value={s.zoneId}
                    onChange={(e) => edit(i, { zoneId: e.target.value })}
                    className={selectCls}
                  >
                    {zonesOf(s.view).map((z) => (
                      <option key={z.id} value={z.id}>
                        {t(z.labelKey)}
                      </option>
                    ))}
                  </select>
                </div>
              )}
            </div>
          ))}
          {suggestions.length > 1 && (
            <button
              type="button"
              onClick={() => accept(suggestions.map((_, i) => i))}
              className="mt-2 w-full rounded-md border border-border px-3 py-2 text-sm font-medium hover:bg-card"
            >
              ✓✓ {t('aiAcceptAll')}
            </button>
          )}
        </div>
      )}
    </div>
  )
}
