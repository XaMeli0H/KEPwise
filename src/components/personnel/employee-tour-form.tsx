'use client'

// Закрепление туров за сотрудником — зеркало employee-vehicle-form, но туров
// может быть несколько: список закреплённых с кнопкой снятия + селект добавления.
// Обе стороны (форма авто и эта) пишут в tours.assigned_employee_id.

import { useState, useTransition } from 'react'
import { assignTourToEmployee } from '@/lib/actions/scheduling'
import { useI18n } from '@/lib/i18n/context'

export interface TourOption {
  id: string
  label: string
  /** Имя текущего ответственного, если тур занят другим сотрудником. */
  assignedTo: string | null
}

export function EmployeeTourForm({
  employeeId,
  tours,
  assignedTourIds,
}: {
  employeeId: string
  tours: TourOption[]
  assignedTourIds: string[]
}) {
  const { t } = useI18n()
  const [assigned, setAssigned] = useState<string[]>(assignedTourIds)
  const [pending, start] = useTransition()
  const [error, setError] = useState(false)

  const assignedTours = tours.filter((tr) => assigned.includes(tr.id))
  const available = tours.filter((tr) => !assigned.includes(tr.id))

  function add(tourId: string) {
    if (!tourId) return
    setError(false)
    start(async () => {
      const res = await assignTourToEmployee({ tour_id: tourId, employee_id: employeeId })
      if (res.ok) setAssigned((cur) => [...cur, tourId])
      else setError(true)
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
      <select
        value=""
        disabled={pending || available.length === 0}
        onChange={(e) => add(e.target.value)}
        className="min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm disabled:opacity-60"
      >
        <option value="">
          {available.length ? `＋ ${t('addTourAssignment')}` : t('noToursYet')}
        </option>
        {available.map((tr) => (
          <option key={tr.id} value={tr.id}>
            {tr.label}
            {tr.assignedTo ? ` · ${tr.assignedTo}` : ''}
          </option>
        ))}
      </select>
      {error && <p className="text-xs text-danger">✕ {t('saveFailed')}</p>}
    </div>
  )
}
