'use client'

// Машина в карточке сотрудника. Водитель — якорь, машина следует за ним, но
// движется машина только актом (решение владельца 16.10): пробег, фото, подписи.
//
// • Машина закреплена — показываем её и две кнопки: «Возврат машины» (акт
//   возврата, /fleet/handover?mode=return) и «Замена машины» (/fleet/replace).
//   Снять машину выбором «—» больше нельзя: это была дыра — машина уходила от
//   человека без единого акта. Сервер тоже отказывает (releaseVehicleFromEmployee).
// • Машины нет — список «Выдать машину…» ведёт в мастер замены с выбранными
//   сотрудником и машиной: он же проводит акт выдачи и, если машина занята
//   другим, его акт сдачи (донор). Мастер выдачи (/fleet/handover?mode=issue)
//   умеет только свободные машины, поэтому не он.
// Оба мастера после акта возвращают сюда (`back`).

import Link from 'next/link'
import { useRouter } from 'next/navigation'
import { AppIcon } from '@/components/ui/app-icon'
import { useI18n } from '@/lib/i18n/context'

export interface VehicleOption {
  id: string
  label: string
  /** Имя текущего водителя, если машина занята другим. */
  occupiedBy: string | null
}

const btnCls =
  'inline-flex min-h-11 items-center justify-center gap-1 rounded-xl border border-border px-3 text-sm font-medium'

export function EmployeeVehicleForm({
  employeeId,
  vehicles,
  currentVehicleId,
}: {
  employeeId: string
  vehicles: VehicleOption[]
  currentVehicleId: string | null
}) {
  const { t } = useI18n()
  const router = useRouter()
  const back = encodeURIComponent(`/employees/${employeeId}`)
  const current = currentVehicleId ? vehicles.find((v) => v.id === currentVehicleId) : undefined

  if (currentVehicleId) {
    return (
      <div className="space-y-2">
        <Link
          prefetch="auto"
          href={`/fleet/${currentVehicleId}`}
          className="flex min-h-11 items-center rounded-xl border border-border bg-muted px-3 text-sm font-medium"
        >
          {current?.label ?? '—'}
        </Link>
        <div className="flex flex-wrap gap-2">
          <Link
            prefetch="auto"
            href={`/fleet/handover?mode=return&employee=${employeeId}&back=${back}`}
            className={btnCls}
          >
            <AppIcon name="key" className="size-4" /> {t('handoverReturn')}
          </Link>
          <Link prefetch="auto" href={`/fleet/replace?employee=${employeeId}&back=${back}`} className={btnCls}>
            {t('replaceVehicleTitle')}
          </Link>
        </div>
        <p className="text-xs text-muted-foreground">{t('empVehicleActHint')}</p>
      </div>
    )
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {vehicles.length === 0 && (
        <p className="w-full text-sm text-muted-foreground">{t('emptyNoVehiclesHint')}</p>
      )}
      <select
        value=""
        aria-label={t('empIssueVehiclePick')}
        disabled={vehicles.length === 0}
        onChange={(e) => {
          if (e.target.value) {
            router.push(`/fleet/replace?employee=${employeeId}&vehicle=${e.target.value}&back=${back}`)
          }
        }}
        className="min-h-11 min-w-0 flex-1 rounded-xl border border-border bg-card px-3 text-sm disabled:opacity-60"
      >
        <option value="" disabled>
          {t('empIssueVehiclePick')}
        </option>
        {vehicles.map((v) => (
          <option key={v.id} value={v.id}>
            {v.label}
            {v.occupiedBy ? ` · ${v.occupiedBy}` : ''}
          </option>
        ))}
      </select>
    </div>
  )
}
