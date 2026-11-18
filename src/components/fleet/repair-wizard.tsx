'use client'

// Мастер кузовного ремонта: выбор открытых меток + резолюция. Метки закрываются
// ссылкой (append-only) — история осмотров не меняется.

import { useEffect, useRef, useState, useTransition } from 'react'
import type { DamageResolution } from '@/types/vehicle-inspection'
import { createBodyRepair } from '@/lib/actions/vehicle-inspection-actions'
import { useI18n } from '@/lib/i18n/context'
import { AppIcon } from '@/components/ui/app-icon'
import { DAMAGE_TYPE_LABEL_KEYS, VIEW_LABEL_KEYS, zoneLabelKey } from '@/lib/fleet/damage-marks'
import { typeColor } from '@/components/fleet/van-damage-inspector'
import type { HubMark } from '@/components/fleet/damage-hub'

interface RepairWizardProps {
  vehicleId: string
  openMarks: HubMark[]
  onCancel: () => void
  /** Вызывается с id закрытых меток — хаб сразу убирает их из открытых. */
  onDone: (closedMarkIds: string[]) => void
  /** Отметки, отмеченные заранее (переход из карточки ДТП): человек пришёл
   *  чинить ПОСЛЕДСТВИЯ КОНКРЕТНОГО ДТП, а не всё открытое на машине. */
  preselectMarkIds?: string[]
}

export function RepairWizard({ vehicleId, openMarks, onCancel, onDone, preselectMarkIds }: RepairWizardProps) {
  const { t, tError } = useI18n()
  // Предвыбор — только начальное состояние: остальные открытые отметки остаются
  // в списке и снимаемы, вдруг чинят заодно.
  const [selected, setSelected] = useState<Record<string, boolean>>(() =>
    Object.fromEntries((preselectMarkIds ?? []).map((id) => [id, true])),
  )
  const [resolution, setResolution] = useState<Record<string, DamageResolution>>({})
  const [note, setNote] = useState('')
  const [actualCost, setActualCost] = useState('')
  const [error, setError] = useState<string | null>(null)
  // Ремонт сохранён, но расход в Веркштат не записан (нет права на мастерскую / сбой):
  // сказать словами, а не закрыть мастер молча.
  const [workshopNotice, setWorkshopNotice] = useState<{ kind: 'no_right' | 'failed'; closedIds: string[] } | null>(null)
  const [isPending, startTransition] = useTransition()
  // Ремонт сохранён, пока висит панель: если её закрыли не кнопкой (родитель убрал мастер),
  // список меток родителя всё равно обновляем — один раз.
  const pendingDone = useRef<string[] | null>(null)
  const onDoneRef = useRef(onDone)
  useEffect(() => {
    onDoneRef.current = onDone
  }, [onDone])
  useEffect(() => {
    pendingDone.current = workshopNotice ? workshopNotice.closedIds : null
  }, [workshopNotice])
  useEffect(
    () => () => {
      const ids = pendingDone.current
      pendingDone.current = null
      if (ids) onDoneRef.current(ids)
    },
    [],
  )

  const selectedIds = openMarks.filter((m) => selected[m.id]).map((m) => m.id)
  const allSelected = openMarks.length > 0 && selectedIds.length === openMarks.length

  function submit() {
    setError(null)
    startTransition(async () => {
      const result = await createBodyRepair(vehicleId, {
        items: selectedIds.map((id) => ({ markId: id, resolution: resolution[id] ?? 'repaired' })),
        note: note.trim() || null,
        actualCost: actualCost === '' ? null : Number(actualCost),
      })
      if (!result.success) setError(tError(result.error))
      else if (result.workshopRecord === 'no_right') setWorkshopNotice({ kind: 'no_right', closedIds: selectedIds })
      else if (result.workshopRecord === 'failed') setWorkshopNotice({ kind: 'failed', closedIds: selectedIds })
      else onDone(selectedIds)
    })
  }

  if (workshopNotice) {
    return (
      <div role="status">
        <p className="mb-3 text-sm">{t(workshopNotice.kind === 'no_right' ? 'dmgWorkshopNoRight' : 'dmgWorkshopFailed')}</p>
        <button
          type="button"
          onClick={() => {
            pendingDone.current = null
            onDone(workshopNotice.closedIds)
          }}
          className="w-full rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground"
        >
          {t('gotIt')}
        </button>
      </div>
    )
  }

  return (
    <div>
      <h3 className="mb-1 text-sm font-semibold"><AppIcon name="wrench" className="inline size-4 -translate-y-px" /> {t('dmgBodyRepair')}</h3>
      <p className="mb-3 text-sm text-muted-foreground">{t('dmgRepairHint')}</p>

      <label className="mb-2 flex items-center gap-2 text-sm">
        <input
          type="checkbox"
          checked={allSelected}
          onChange={(e) => {
            const on = e.target.checked
            setSelected(Object.fromEntries(openMarks.map((m) => [m.id, on])))
          }}
          className="h-4 w-4"
        />
        {t('dmgSelectAll')} ({openMarks.length})
      </label>

      {openMarks.map((m, i) => (
        <div key={m.id} className="flex items-center gap-2.5 border-b border-border py-2 text-sm">
          <input
            type="checkbox"
            checked={Boolean(selected[m.id])}
            onChange={(e) => setSelected((s) => ({ ...s, [m.id]: e.target.checked }))}
            className="h-4 w-4"
          />
          <span
            className="inline-flex h-[22px] w-[22px] shrink-0 items-center justify-center rounded-full text-xs font-bold text-white"
            style={{ backgroundColor: typeColor(m.damageType) }}
          >
            {i + 1}
          </span>
          <span>{m.damageType ? t(DAMAGE_TYPE_LABEL_KEYS[m.damageType]) : m.label}</span>
          <span className="text-muted-foreground">
            · {zoneLabelKey(m.view, m.zoneId) ? t(zoneLabelKey(m.view, m.zoneId)!) : m.label} · {t(VIEW_LABEL_KEYS[m.view])}
          </span>
          <select
            disabled={!selected[m.id]}
            value={resolution[m.id] ?? 'repaired'}
            onChange={(e) => setResolution((r) => ({ ...r, [m.id]: e.target.value as DamageResolution }))}
            className="ml-auto rounded-lg border border-border bg-card px-2 py-1.5 text-xs disabled:opacity-40"
          >
            <option value="repaired">{t('resolutionRepaired')}</option>
            <option value="replaced">{t('resolutionReplaced')}</option>
          </select>
        </div>
      ))}

      <label className="mb-1 mt-3 block text-sm text-muted-foreground">{t('dmgActualCostLabel')}</label>
      <input
        type="number"
        min={0}
        step={10}
        value={actualCost}
        onChange={(e) => setActualCost(e.target.value)}
        placeholder="0"
        className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
      />

      <label className="mb-1 mt-3 block text-sm text-muted-foreground">{t('comment')}</label>
      <textarea
        value={note}
        onChange={(e) => setNote(e.target.value)}
        rows={2}
        className="w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm"
      />

      {error && <p className="mt-2 text-sm text-danger">{error}</p>}

      {/* Закрытие не отменить (отчёт с подписями — доказательство, qa/decisions.md). Обратный
          путь — завести повреждение заново; до 17.11 об этом человеку нигде не говорилось. */}
      <p className="mt-3 text-xs text-muted-foreground">{t('dmgRepairNoUndo')}</p>

      <div className="mt-3 flex gap-2">
        <button type="button" onClick={onCancel} className="flex-1 rounded-md border border-border px-4 py-2 text-sm font-medium">
          {t('cancel')}
        </button>
        <button
          type="button"
          onClick={submit}
          disabled={selectedIds.length === 0 || isPending}
          className="flex-1 rounded-md bg-accent px-4 py-2 text-sm font-medium text-accent-foreground disabled:opacity-50"
        >
          {isPending ? t('inspectionSaving') : `${t('dmgDoRepair')} ✓`}
        </button>
      </div>
    </div>
  )
}
