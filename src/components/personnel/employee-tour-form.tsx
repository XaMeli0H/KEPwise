'use client'

// Закрепление туров за сотрудником — водитель якорь: тур (и его индекс) едут
// за водителем, машина только показывает их. Туров может быть несколько:
// список закреплённых с кнопкой снятия + селект добавления + создание нового
// тура на месте (номер + индекс/зона).
//
// FLEX — первым вариантом того же выбора (решение владельца 04.10, вместо
// галочки в редактировании): курьер без своего тура, на доске Tourenplanung
// идёт вниз списка. Выбран — наверху строка «FLEX» с крестиком.

import { useState, useTransition } from 'react'
import { assignTourToEmployee, createTourForEmployee, setEmployeeFlex } from '@/lib/actions/scheduling'
import { useI18n } from '@/lib/i18n/context'

export interface TourOption {
  id: string
  label: string
  /** Имя текущего ответственного, если тур занят другим сотрудником. */
  assignedTo: string | null
}

const NEW = '__new__'
const FLEX = '__flex__'

export function EmployeeTourForm({
  employeeId,
  tours,
  assignedTourIds,
  isFlex = false,
}: {
  employeeId: string
  tours: TourOption[]
  assignedTourIds: string[]
  isFlex?: boolean
}) {
  const { t } = useI18n()
  const [allTours, setAllTours] = useState<TourOption[]>(tours)
  const [assigned, setAssigned] = useState<string[]>(assignedTourIds)
  const [creating, setCreating] = useState(false)
  const [newNumber, setNewNumber] = useState('')
  const [newZone, setNewZone] = useState('')
  const [pending, start] = useTransition()
  const [error, setError] = useState(false)
  const [flex, setFlex] = useState(isFlex)

  function toggleFlex(next: boolean) {
    setError(false)
    start(async () => {
      const res = await setEmployeeFlex({ employee_id: employeeId, is_flex: next })
      if (res.ok) setFlex(next)
      else setError(true)
    })
  }

  const assignedTours = allTours.filter((tr) => assigned.includes(tr.id))
  const available = allTours.filter((tr) => !assigned.includes(tr.id))

  function add(tourId: string) {
    if (!tourId) return
    if (tourId === NEW) {
      setCreating(true)
      return
    }
    if (tourId === FLEX) {
      toggleFlex(true)
      return
    }
    setError(false)
    start(async () => {
      const res = await assignTourToEmployee({ tour_id: tourId, employee_id: employeeId })
      if (res.ok) setAssigned((cur) => [...cur, tourId])
      else setError(true)
    })
  }

  function createAndAssign() {
    const number = newNumber.trim()
    if (!number) return
    setError(false)
    start(async () => {
      const res = await createTourForEmployee({
        tour_number: number,
        zone: newZone.trim() || null,
        employee_id: employeeId,
      })
      if (res.ok && res.tour) {
        const label = `${res.tour.tour_number}${newZone.trim() ? ` · ${newZone.trim()}` : ''}`
        setAllTours((cur) =>
          cur.some((tr) => tr.id === res.tour!.id)
            ? cur
            : [...cur, { id: res.tour!.id, label, assignedTo: null }],
        )
        setAssigned((cur) => (cur.includes(res.tour!.id) ? cur : [...cur, res.tour!.id]))
        setCreating(false)
        setNewNumber('')
        setNewZone('')
      } else {
        setError(true)
      }
    })
  }

  function remove(tourId: string) {
    setError(false)
    start(async () => {
      const res = await assignTourToEmployee({ tour_id: tourId, employee_id: null })
      if (res.ok) setAssigned((cur) => cur.filter((id) => id !== tourId))
      else setError(true)
    })
  }

  return (
    <div className="space-y-2">
      {flex && (
        <div className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-accent/40 bg-accent/10 px-3 text-sm">
          <span className="min-w-0">
            <span className="font-semibold">FLEX</span>
            <span className="block truncate text-xs text-muted-foreground">{t('tourFlexHint')}</span>
          </span>
          <button
            type="button"
            disabled={pending}
            onClick={() => toggleFlex(false)}
            aria-label="✕ FLEX"
            className="shrink-0 rounded-lg px-2 py-1 text-muted-foreground hover:bg-muted disabled:opacity-50"
          >
            ✕
          </button>
        </div>
      )}
      {assignedTours.length > 0 && (
        <ul className="space-y-1.5">
          {assignedTours.map((tr) => (
            <li
              key={tr.id}
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border px-3 text-sm"
            >
              <span className="truncate">{tr.label}</span>
              <button
                type="button"
                disabled={pending}
                onClick={() => remove(tr.id)}
                aria-label={`✕ ${tr.label}`}
                className="shrink-0 rounded-lg px-2 py-1 text-muted-foreground hover:bg-muted disabled:opacity-50"
              >
                ✕
              </button>
            </li>
          ))}
        </ul>
      )}
      {creating ? (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2">
            <input
              value={newNumber}
              onChange={(e) => setNewNumber(e.target.value)}
              placeholder={`${t('tour')} · 6402`}
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
            />
            <input
              value={newZone}
              onChange={(e) => setNewZone(e.target.value)}
              placeholder={t('postalCode')}
              className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm"
            />
          </div>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending || !newNumber.trim()}
              onClick={createAndAssign}
              className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              {t('save')}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => setCreating(false)}
              className="min-h-11 rounded-xl border border-border px-3 text-sm disabled:opacity-50"
            >
              {t('cancel')}
            </button>
          </div>
        </div>
      ) : (
        <select
          value=""
          disabled={pending}
          onChange={(e) => add(e.target.value)}
          className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm disabled:opacity-60"
        >
          <option value="">＋ {t('addTourAssignment')}</option>
          {!flex && <option value={FLEX}>FLEX — {t('tourFlexHint')}</option>}
          {available.map((tr) => (
            <option key={tr.id} value={tr.id}>
              {tr.label}
              {tr.assignedTo ? ` · ${tr.assignedTo}` : ''}
            </option>
          ))}
          <option value={NEW}>＋ {t('createNewTour')}…</option>
        </select>
      )}
      {error && <p className="text-xs text-danger">✕ {t('saveFailed')}</p>}
    </div>
  )
}
