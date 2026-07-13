'use client'

// Управление турами на странице «Сотрудники» (водитель — якорь, туры живут
// здесь): список активных туров с ответственным, добавление нового
// (номер + индекс/зона) и архив неактуальных. Архив вместо удаления —
// правило проекта: тур уходит из селектов, история жалоб не теряется.

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { createTour, setTourActive } from '@/lib/actions/scheduling'
import { useI18n } from '@/lib/i18n/context'

export interface ManagedTour {
  id: string
  tour_number: string
  zone: string | null
  holder: string | null
}

export function TourManager({ tours }: { tours: ManagedTour[] }) {
  const { t } = useI18n()
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [newNumber, setNewNumber] = useState('')
  const [newZone, setNewZone] = useState('')
  const [pending, start] = useTransition()
  const [error, setError] = useState(false)

  function addTour() {
    const number = newNumber.trim()
    if (!number) return
    setError(false)
    start(async () => {
      try {
        await createTour({ tour_number: number, zone: newZone.trim() || null })
        setNewNumber('')
        setNewZone('')
        router.refresh()
      } catch {
        setError(true)
      }
    })
  }

  function archive(tourId: string) {
    setError(false)
    start(async () => {
      const res = await setTourActive({ tour_id: tourId, is_active: false })
      if (res.ok) router.refresh()
      else setError(true)
    })
  }

  return (
    <section className="rounded-2xl bg-card p-4 shadow-sm">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="flex w-full items-center justify-between text-sm font-medium"
      >
        <span>
          {t('toursTitle')}{' '}
          <span className="font-normal text-muted-foreground">· {tours.length}</span>
        </span>
        <span className="text-muted-foreground">{open ? '▴' : '▾'}</span>
      </button>
      {open && (
        <div className="mt-3 space-y-2">
          {tours.map((tr) => (
            <div
              key={tr.id}
              className="flex min-h-11 items-center justify-between gap-2 rounded-xl border border-border px-3 text-sm"
            >
              <span className="min-w-0 truncate">
                {tr.tour_number}
                {tr.zone ? ` · ${tr.zone}` : ''}
                {tr.holder && (
                  <span className="text-muted-foreground"> · {tr.holder}</span>
                )}
              </span>
              <button
                type="button"
                disabled={pending}
                onClick={() => archive(tr.id)}
                className="shrink-0 rounded-lg px-2 py-1 text-xs text-muted-foreground hover:bg-muted disabled:opacity-50"
              >
                {t('tourArchive')}
              </button>
            </div>
          ))}
          <div className="grid grid-cols-[1fr_1fr_auto] gap-2 pt-1">
            <input
              value={newNumber}
              onChange={(e) => setNewNumber(e.target.value)}
              placeholder={`${t('tour')} · 6402`}
              className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
            />
            <input
              value={newZone}
              onChange={(e) => setNewZone(e.target.value)}
              placeholder={t('postalCode')}
              className="min-h-11 w-full rounded-xl border border-border bg-background px-3 text-sm"
            />
            <button
              type="button"
              disabled={pending || !newNumber.trim()}
              onClick={addTour}
              aria-label={t('createNewTour')}
              className="min-h-11 rounded-full bg-accent px-4 text-sm font-medium text-accent-foreground disabled:opacity-50"
            >
              ＋
            </button>
          </div>
          {error && <p className="text-xs text-danger">✕ {t('saveFailed')}</p>}
        </div>
      )}
    </section>
  )
}
