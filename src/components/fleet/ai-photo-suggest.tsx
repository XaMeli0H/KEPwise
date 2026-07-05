'use client'

// Кнопка «Анализ фото ИИ» в шаге 1 мастера осмотра: фото → сжатие →
// параллельно загрузка в Storage и Vision-анализ → карточки-предложения →
// подтверждённые становятся обычными метками (source:'ai').
// Fail-soft: любая ошибка/лимит не мешает ручной разметке.

import { useState } from 'react'
import type { DamageMark } from '@/types/vehicle-inspection'
import type { AiMarkSuggestion } from '@/lib/ai/damage-vision-normalize'
import { compressImage, uploadDamageBlob } from '@/lib/fleet/photo-upload'
import {
  DAMAGE_TYPE_LABEL_KEYS,
  VIEW_LABEL_KEYS,
} from '@/lib/fleet/damage-marks'
import { DAMAGE_TYPE_COLORS } from '@/components/fleet/van-damage-inspector'
import { useI18n } from '@/lib/i18n/context'

interface AiUsageInfo {
  count: number
  limit: number
  status: 'ok' | 'warning' | 'blocked'
}

interface AiPhotoSuggestProps {
  orgId: string
  /** Принятые предложения (уже как DamageMark) + предпросмотр фото. */
  onAccept: (marks: DamageMark[], previewUrl: string) => void
}

type Phase = 'idle' | 'analyzing' | 'suggesting'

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

export function AiPhotoSuggest({ orgId, onAccept }: AiPhotoSuggestProps) {
  const { t } = useI18n()
  const [phase, setPhase] = useState<Phase>('idle')
  const [suggestions, setSuggestions] = useState<AiMarkSuggestion[]>([])
  const [photoUrl, setPhotoUrl] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [warning, setWarning] = useState<string | null>(null)
  const [hidden, setHidden] = useState(false)

  if (hidden) return null

  async function analyze(files: File[]) {
    const file = files[0]
    setNotice(null)
    setWarning(null)
    setSuggestions([])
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
      setSuggestions(data.marks)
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

  function accept(indices: number[]) {
    if (!previewUrl) return
    const accepted = indices.map((i) => toMark(suggestions[i]))
    onAccept(accepted, previewUrl)
    const rest = suggestions.filter((_, i) => !indices.includes(i))
    setSuggestions(rest)
    if (rest.length === 0) setPhase('idle')
  }

  function dismiss(index: number) {
    const rest = suggestions.filter((_, i) => i !== index)
    setSuggestions(rest)
    if (rest.length === 0) setPhase('idle')
  }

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
            <span className="animate-pulse">✨ {t('aiAnalyzing')}</span>
          ) : (
            <>✨ {t('aiPhotoAnalyze')}</>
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
            <h4 className="text-sm font-semibold">✨ {t('aiSuggestionsTitle')}</h4>
            {previewUrl && (
              // eslint-disable-next-line @next/next/no-img-element
              <img src={previewUrl} alt="" className="h-9 w-9 rounded-md object-cover" />
            )}
          </div>
          {suggestions.map((s, i) => (
            <div
              key={`${s.view}-${s.zoneId}-${i}`}
              className="flex items-center gap-2.5 border-b border-border py-2 text-sm"
            >
              <span
                className="h-2.5 w-2.5 shrink-0 rounded-full"
                style={{ backgroundColor: DAMAGE_TYPE_COLORS[s.damageType] }}
              />
              <span className="min-w-0 flex-1">
                {t(DAMAGE_TYPE_LABEL_KEYS[s.damageType])}
                <span className="text-muted-foreground">
                  {' '}· {t(s.labelKey)} · {t(VIEW_LABEL_KEYS[s.view])}
                </span>
              </span>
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
