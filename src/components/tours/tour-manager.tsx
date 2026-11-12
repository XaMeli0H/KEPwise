'use client'

// Управление турами (перенесено из «Сотрудников» в «Операции», решение 50):
// список с ответственным и нормой километров, создание нового тура, архив и
// возврат из архива. Назначение тура на человека здесь не делается — оно
// осталось в карточке сотрудника: водитель якорь, тур следует за ним.
//
// Нормы вводятся ТАБЛИЦЕЙ и уходят одной кнопкой (решение 48): после импорта
// сотрудников туров бывает несколько десятков, и тридцать отдельных форм никто
// открывать не станет. Пустое поле — пропуск, а не ноль: «норму ещё не знаю» и
// «круг нулевой длины» — разные вещи, и второго не бывает.
//
// Поэтому же у строки с уже заданной нормой есть отдельная кнопка «Убрать
// норму»: пустым полем её не снять (оно означает пропуск), а ошибочно
// заведённая норма иначе осталась бы навсегда и продолжала бы рождать находки
// аудита топлива.
//
// Архив вместо удаления — правило проекта: тур уходит из селектов, история
// жалоб и планов на него не теряется.
//
// «Изменить» (04.10): номер и индекс правятся прямо в строке — после импорта
// туры приходят без индекса, а Auftraggeber иногда перенумеровывает районы. Норма
// остаётся в общей таблице: её правят пачкой, номер — по одному.

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { createTour, saveTourNorms, setTourActive, updateTour } from '@/lib/actions/scheduling'
import { useI18n } from '@/lib/i18n/context'
import { interpolate } from '@/lib/i18n/interpolate'
import { errorCode } from '@/lib/i18n/action-errors'
import { useGuardedSubmit } from '@/lib/hooks/use-guarded-submit'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { useConfirm } from '@/components/ui/confirm-dialog'
// Только тип: сам модуль серверный (читает базу), в браузер он не уезжает.
import type { ManagedTour } from '@/lib/tours/query'

export function TourManager({
  tours,
  archived,
  canEdit,
  subscriptionReadOnly = false,
  flexRow = null,
}: {
  tours: ManagedTour[]
  archived: ManagedTour[]
  canEdit: boolean
  /** Запись закрыла подписка, а не право: текст про «право изменять» соврал бы. */
  subscriptionReadOnly?: boolean
  /** Закреплённая строка «Курьеры без тура (FLEX)»; в режиме «Все локации» её нет. */
  flexRow?: React.ReactNode
}) {
  const { t, tError } = useI18n()
  const router = useRouter()
  // Правки норм держим ОТДЕЛЬНО от значений тура: после сохранения достаточно
  // их сбросить, и строки показывают то, что действительно лежит в базе.
  const [edits, setEdits] = useState<Record<string, string>>({})
  const [cleared, setCleared] = useState<Set<string>>(new Set())
  const [newNumber, setNewNumber] = useState('')
  const [newZone, setNewZone] = useState('')
  const [showArchive, setShowArchive] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)
  const [pending, run] = useGuardedSubmit()
  const { confirm, dialog } = useConfirm()
  // Номер из архива при создании: второй тур с тем же номером завести нельзя
  // (unique в локации), поэтому рядом с ошибкой — кнопка вернуть старый.
  const [restoreOffer, setRestoreOffer] = useState<ManagedTour | null>(null)

  const shown = (tr: ManagedTour) => edits[tr.id] ?? (tr.km_norm != null ? String(tr.km_norm) : '')

  function reset() {
    setEdits({})
    setCleared(new Set())
  }

  function toggleClear(id: string) {
    setCleared((prev) => {
      const next = new Set(prev)
      if (next.has(id)) next.delete(id)
      else next.add(id)
      return next
    })
    setEdits((prev) => ({ ...prev, [id]: '' }))
  }

  function addTour() {
    const number = newNumber.trim()
    if (!number) return
    setError(null)
    setStatus(null)
    run(async () => {
      setRestoreOffer(null)
      try {
        await createTour({ tour_number: number, zone: newZone.trim() || null })
        setNewNumber('')
        setNewZone('')
        router.refresh()
      } catch (e) {
        const code = errorCode(e)
        setError(tError(code))
        if (code?.startsWith('errTourInArchive:')) {
          setRestoreOffer(archived.find((a) => a.tour_number === number) ?? null)
        }
      }
    })
  }

  async function archiveTour(tour: ManagedTour) {
    // Архив снимает ответственного: одним случайным касанием водитель терял тур.
    const text = tour.holder
      ? interpolate(t('tourArchiveConfirmHolder'), { n: tour.tour_number, name: tour.holder })
      : interpolate(t('tourArchiveConfirm'), { n: tour.tour_number })
    if (!(await confirm(text))) return
    setActive(tour.id, false)
  }

  function setActive(tourId: string, isActive: boolean) {
    setError(null)
    setStatus(null)
    setRestoreOffer(null)
    run(async () => {
      const res = await setTourActive({ tour_id: tourId, is_active: isActive })
      if (res.ok) {
        reset()
        router.refresh()
      } else {
        setError(tError(res.error))
      }
    })
  }

  function saveNorms() {
    setError(null)
    setStatus(null)
    run(async () => {
      const rows = tours
        .filter((tr) => cleared.has(tr.id) || (edits[tr.id] ?? '').trim() !== '')
        .map((tr) =>
          cleared.has(tr.id)
            ? { tourId: tr.id, clear: true }
            : { tourId: tr.id, kmNorm: edits[tr.id] },
        )
      if (rows.length === 0) {
        setError(t('tourNormNothing'))
        return
      }
      try {
        const res = await saveTourNorms(rows)
        if (res.ok) {
          reset()
          setStatus(interpolate(t('tourNormSaved'), { n: res.saved ?? 0 }))
          router.refresh()
          return
        }
        // Часть норм уже в базе: сказать «не вышло» значит соврать — человек
        // набрал бы те же числа второй раз, не понимая, что половина сохранена.
        if (res.error === 'tourNormPartial') {
          setStatus(`${tError(res.error)} · ${interpolate(t('tourNormSaved'), { n: res.saved ?? 0 })}`)
          router.refresh()
          return
        }
        setError(tError(res.error))
      } catch (e) {
        setError(tError(errorCode(e)))
      }
    })
  }

  const dirty = cleared.size > 0 || Object.values(edits).some((v) => v.trim() !== '')

  return (
    <div className="space-y-3">
      {dialog}
      {!canEdit && (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t(subscriptionReadOnly ? 'billingReadOnlyBanner' : 'toursViewOnly')}</p>
      )}

      {tours.length === 0 ? (
        <p className="rounded-2xl bg-card p-4 text-sm text-muted-foreground shadow-sm">{t('toursEmpty')}</p>
      ) : (
        <ul className="space-y-2">
          {tours.map((tr) => (
            <li key={tr.id} className="rounded-2xl bg-card p-3 shadow-sm">
              <TourRow
                tour={tr}
                value={shown(tr)}
                cleared={cleared.has(tr.id)}
                canEdit={canEdit}
                disabled={pending}
                onChange={(text) => setEdits((prev) => ({ ...prev, [tr.id]: text }))}
                onToggleClear={() => toggleClear(tr.id)}
                onArchive={() => void archiveTour(tr)}
              />
            </li>
          ))}
        </ul>
      )}

      {error && (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      )}
      {restoreOffer && canEdit && (
        <Button variant="secondary" disabled={pending} onClick={() => setActive(restoreOffer.id, true)} className="w-full">
          {t('tourRestore')} · {restoreOffer.tour_number}
        </Button>
      )}
      {status && (
        <p role="status" className="text-sm text-muted-foreground">
          {status}
        </p>
      )}

      {canEdit && tours.length > 0 && (
        <Button onClick={saveNorms} loading={pending} disabled={pending || !dirty} className="w-full">
          {t('tourNormSave')}
        </Button>
      )}

      {/* Строка нормы FLEX со своей кнопкой — ПОД кнопкой норм туров: каждая кнопка
          стоит прямо под тем, что сохраняет, иначе норма FLEX оставалась несохранённой
          под надписью «сохранено». */}
      {flexRow}

      {canEdit && (
        <section className="rounded-2xl bg-card p-3 shadow-sm">
          <p className="mb-2 text-sm font-medium">{t('createNewTour')}</p>
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2">
            <Input
              value={newNumber}
              onChange={(e) => setNewNumber(e.target.value)}
              placeholder={`${t('tour')} · 6402`}
              aria-label={t('tour')}
            />
            <Input
              value={newZone}
              onChange={(e) => setNewZone(e.target.value)}
              placeholder={t('postalCode')}
              aria-label={t('postalCode')}
            />
            <Button
              onClick={addTour}
              disabled={pending || !newNumber.trim()}
              aria-label={t('createNewTour')}
              className="shrink-0"
            >
              ＋
            </Button>
          </div>
        </section>
      )}

      {archived.length > 0 && (
        <div className="space-y-2">
          <p className="text-center">
            <button
              type="button"
              onClick={() => setShowArchive((v) => !v)}
              className="min-h-11 text-xs text-muted-foreground underline"
            >
              {t('showArchived')} · {archived.length}
            </button>
          </p>
          {showArchive &&
            archived.map((tr) => (
              <div
                key={tr.id}
                className="flex min-h-11 items-center justify-between gap-2 rounded-2xl bg-card px-3 py-2 text-sm shadow-sm"
              >
                <span className="min-w-0 truncate text-muted-foreground">
                  {tr.tour_number}
                  {tr.zone ? ` · ${tr.zone}` : ''} · {t('archivedLabel')}
                </span>
                {canEdit && (
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() => setActive(tr.id, true)}
                    className="min-h-11 shrink-0 rounded-lg px-2 text-xs font-medium text-accent disabled:opacity-50"
                  >
                    {t('tourRestore')}
                  </button>
                )}
              </div>
            ))}
        </div>
      )}
    </div>
  )
}

function TourRow({
  tour,
  value,
  cleared,
  canEdit,
  disabled,
  onChange,
  onToggleClear,
  onArchive,
}: {
  tour: ManagedTour
  value: string
  cleared: boolean
  canEdit: boolean
  disabled: boolean
  onChange: (text: string) => void
  onToggleClear: () => void
  onArchive: () => void
}) {
  const { t, tError } = useI18n()
  const router = useRouter()
  const [editing, setEditing] = useState(false)
  const [number, setNumber] = useState(tour.tour_number)
  const [zone, setZone] = useState(tour.zone ?? '')
  const [editError, setEditError] = useState<string | null>(null)
  const [saving, runSave] = useGuardedSubmit()

  function startEdit() {
    setNumber(tour.tour_number)
    setZone(tour.zone ?? '')
    setEditError(null)
    setEditing(true)
  }

  function saveEdit() {
    setEditError(null)
    runSave(async () => {
      try {
        const res = await updateTour({ tour_id: tour.id, tour_number: number, zone })
        if (res.ok) {
          setEditing(false)
          router.refresh()
        } else {
          setEditError(tError(res.error))
        }
      } catch (e) {
        setEditError(tError(errorCode(e)))
      }
    })
  }

  return (
    <div className="space-y-2">
      {editing ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
              {t('tour')}
              <Input value={number} onChange={(e) => setNumber(e.target.value)} autoComplete="off" />
            </label>
            <label className="flex min-w-0 flex-col gap-1 text-xs text-muted-foreground">
              {t('postalCode')}
              <Input value={zone} onChange={(e) => setZone(e.target.value)} autoComplete="off" />
            </label>
          </div>
          {editError && (
            <p role="alert" className="text-sm text-danger">
              {editError}
            </p>
          )}
          <div className="flex gap-2">
            <Button onClick={saveEdit} loading={saving} disabled={saving || !number.trim()} className="flex-1">
              {t('save')}
            </Button>
            <Button variant="secondary" disabled={saving} onClick={() => setEditing(false)} className="flex-1">
              {t('cancel')}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">
              {tour.tour_number}
              {tour.zone ? (
                <span className="font-normal text-muted-foreground"> · {tour.zone}</span>
              ) : (
                canEdit && <span className="font-normal text-muted-foreground"> · {t('tourNoZone')}</span>
              )}
            </p>
            <p className="truncate text-xs text-muted-foreground">
              {tour.holder ?? t('tourNoHolder')}
            </p>
          </div>
          {canEdit && (
            <div className="flex shrink-0">
              <button
                type="button"
                disabled={disabled}
                onClick={startEdit}
                className="min-h-11 rounded-lg px-2 text-xs font-medium text-accent hover:bg-muted disabled:opacity-50"
              >
                {t('edit')}
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={onArchive}
                className="min-h-11 rounded-lg px-2 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
              >
                {t('tourArchive')}
              </button>
            </div>
          )}
        </div>
      )}

      {canEdit ? (
        <div className="flex items-center gap-2">
          <label htmlFor={`norm-${tour.id}`} className="shrink-0 text-xs text-muted-foreground">
            {t('tourNorm')}
          </label>
          <Input
            id={`norm-${tour.id}`}
            // Не type="number": разряды пишут пробелом и точкой, а числовое поле
            // их не принимает и молча оставляет строку пустой.
            type="text"
            inputMode="numeric"
            autoComplete="off"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            placeholder={tour.km_norm == null ? t('tourNormNone') : ''}
            className="tabular-nums"
          />
          <span className="shrink-0 text-xs text-muted-foreground">{t('km')}</span>
          {tour.km_norm != null && (
            <button
              type="button"
              disabled={disabled}
              onClick={onToggleClear}
              className={`min-h-11 shrink-0 rounded-lg px-2 text-xs disabled:opacity-50 ${
                cleared ? 'font-medium text-accent' : 'text-muted-foreground'
              }`}
            >
              {cleared ? t('cancel') : t('tourNormClear')}
            </button>
          )}
        </div>
      ) : (
        <p className="text-xs text-muted-foreground tabular-nums">
          {t('tourNorm')}: {tour.km_norm != null ? `${tour.km_norm} ${t('km')}` : t('tourNormNone')}
        </p>
      )}

      {cleared && <p className="text-xs text-warning">{t('tourNormWillClear')}</p>}
    </div>
  )
}
