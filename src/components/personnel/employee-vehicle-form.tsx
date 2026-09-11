'use client'

// Закрепление машины за сотрудником. Выбор новой машины ведёт на экран передачи
// (осмотр повреждений + подписи + одометр) — обычная правка поля здесь мутирует
// только снятие без замены, для которого ceremony не нужна.

import { useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { releaseVehicleFromEmployee } from '@/lib/actions/fleet'
import { useI18n } from '@/lib/i18n/context'

export interface VehicleOption {
  id: string
  label: string
  /** Имя текущего водителя, если машина занята другим. */
  occupiedBy: string | null
}

export function EmployeeVehicleForm({
  employeeId,
  vehicles,
  currentVehicleId,
}: {
  employeeId: string
  vehicles: VehicleOption[]
  currentVehicleId: string | null
}) {
  const { tError } = useI18n()
  const { t } = useI18n()
  const router = useRouter()
  const [value, setValue] = useState(currentVehicleId ?? '')
  const [pending, start] = useTransition()
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  function save(next: string) {
    if (next) {
      router.push(`/fleet/replace?employee=${employeeId}&vehicle=${next}`)
      return
    }
    setValue(next)
    setError(null)
    start(async () => {
      const res = await releaseVehicleFromEmployee(employeeId)
      if (res.ok) {
        setSaved(true)
        setTimeout(() => setSaved(false), 1500)
      } else {
        setError(tError(res.error))
        setValue(currentVehicleId ?? '')
      }
    })
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {vehicles.length === 0 && (
        <p className="w-full text-sm text-muted-foreground">{t("emptyNoVehiclesHint")}</p>
      )}
      <select
        value={value}
        disabled={pending}
        onChange={(e) => save(e.target.value)}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm disabled:opacity-60"
      >
        <option value="">—</option>
        {vehicles.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
            {v.occupiedBy && v.id !== currentVehicleId ? ` · ${v.occupiedBy}` : ''}
          </option>
        ))}
      </select>
      {saved && <span className="text-sm text-success">✓</span>}
      {error && <span className="text-sm text-danger">✕</span>}
    </div>
  )
}
