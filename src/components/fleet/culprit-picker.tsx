'use client'

// «Кто виноват» в акте повреждения — поиск по сотрудникам вместо длинного
// <select> (владелец 16.10: у фирмы на 60+ человек список листать нельзя).
// Ищем по имени и табельному номеру, как в остальных выборах сотрудника.
// Пустое поле — «виновник не установлен»: значение '' уходит на сервер как
// null, ровно как прежний пункт «не установлен» в списке.

import { Combobox, type ComboboxOption } from '@/components/ui/combobox'
import { useI18n } from '@/lib/i18n/context'

export interface CulpritOption {
  id: string
  full_name: string
  employee_code?: string | null
}

export function culpritOptions(drivers: CulpritOption[]): ComboboxOption[] {
  return drivers.map((d) => ({
    value: d.id,
    label: d.full_name,
    hint: d.employee_code ?? undefined,
    searchText: `${d.full_name} ${d.employee_code ?? ''}`.toLowerCase(),
  }))
}

export function CulpritPicker({
  drivers,
  value,
  onChange,
  className = '',
}: {
  drivers: CulpritOption[]
  value: string
  onChange: (id: string) => void
  className?: string
}) {
  const { t } = useI18n()
  return (
    <div className={className}>
      <Combobox
        options={culpritOptions(drivers)}
        value={value}
        onChange={onChange}
        placeholder={t('rptEmployeeSearch')}
      />
      {!value && <p className="mt-1 text-xs text-muted-foreground">{t('dmgCulpritUnknown')}</p>}
    </div>
  )
}
