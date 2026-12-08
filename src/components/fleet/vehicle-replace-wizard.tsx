'use client'

// Мастер «Замена автомобиля» — одна прокручиваемая страница, без кнопок
// «дальше» на каждом шаге: поля появляются по мере заполнения, одна кнопка
// отправки внизу. Прежний водитель новой машины (донор), если был, снимается
// тихо — без осмотра и без подписи с его стороны.

import { useEffect, useState, useTransition } from 'react'
import { useLeave } from '@/components/layout/use-leave'
import { useI18n } from '@/lib/i18n/context'
import { formatDate } from '@/lib/i18n/datetime'
import {
  replaceDriverVehicle,
  getEmployeeCurrentVehicle,
  getVehicleReplaceInfo,
  type EmployeeCurrentVehicleInfo,
  type VehicleReplaceInfo,
} from '@/lib/actions/vehicle-handover-actions'
import { compressImage, uploadDamageBlob } from '@/lib/fleet/photo-upload'
import { comparePlates } from '@/lib/fleet/sort'
import type { LastCheck } from '@/lib/fleet/last-handover'
import { DamageMarksEditor, MarksList } from '@/components/fleet/van-damage-inspector'
import { SignaturePad } from '@/components/fleet/signature-pad'
import { PhotoPicker, type PendingPhoto } from '@/components/fleet/photo-picker'
import { TrackerOdometerNote } from '@/components/fleet/tracker-odometer-note'
import { filledFlag, initialOdometerValue } from '@/lib/telematics/tracker-note'
import { localToday } from '@/lib/i18n/local-date'
import { AppIcon } from '@/components/ui/app-icon'
import { ActOdometerWarning, actOdometerNeedsConfirm } from '@/components/fleet/act-odometer-warning'
import { ActOdometerUnchanged, actOdometerReasonMissing } from '@/components/fleet/act-odometer-unchanged'
import { Combobox, type ComboboxOption } from '@/components/ui/combobox'
import type { HandoverPhotoInput, HandoverReason } from '@/types/vehicle-handover'
import type { DamageMark } from '@/types/vehicle-inspection'
import { dfzLeavePath, noticeLeavePath } from '@/lib/fleet/handover-leave'

export interface ReplaceDriverOption {
  id: string
  full_name: string
  /** Госномер нынешней машины — внутренний номер парка в списке не показываем (23.10). */
  currentVehiclePlate: string | null
  /** YYYY-MM-DD последней передачи нынешней машины — в скобках после госномера. */
  /** Когда машину в последний раз проверяли: акт или осмотр повреждений (24.10). */
  lastCheck?: LastCheck | null
}

export interface ReplaceVehicleOption {
  id: string
  /** Внутренний номер парка людям не показываем и не ищем по нему (23.10); страница может не передавать. */
  plate_number: string
  make: string
  model: string
  occupantName: string | null
  /** За кем машина закреплена сейчас — его нельзя выбрать получателем этой же машины. */
  occupantId: string | null
  /** Ответственный сегодня в отпуске / отсутствует — готовая подпись (05.10). */
  occupantAway?: string | null
  /** YYYY-MM-DD последней передачи этой машины — подсказкой под строкой (23.10). */
  /** Когда машину в последний раз проверяли: акт или осмотр повреждений (24.10). */
  lastCheck?: LastCheck | null
}

interface LegState {
  odometerKm: string
  note: string
  photos: PendingPhoto[]
  /** Почему пробег не менялся (05.11) — только у машины, которую сдаёт водитель. */
  unchangedReason: string
}

const EMPTY_LEG: LegState = { odometerKm: '', note: '', photos: [], unchangedReason: '' }

const REASON_OPTIONS: { value: HandoverReason; labelKey: string }[] = [
  { value: 'scheduled', labelKey: 'replaceReasonScheduled' },
  { value: 'accident', labelKey: 'replaceReasonAccident' },
  { value: 'breakdown', labelKey: 'replaceReasonBreakdown' },
  { value: 'reassignment', labelKey: 'replaceReasonReassignment' },
  { value: 'other', labelKey: 'replaceReasonOther' },
]

interface VehicleReplaceWizardProps {
  orgId: string
  employees: ReplaceDriverOption[]
  vehicles: ReplaceVehicleOption[]
  fixedEmployeeId?: string
  fixedVehicleId?: string
  fixedReason?: HandoverReason
  archivedVehicleId?: string
  /** Кто проводит замену — подставляется в имя под второй подписью. */
  performerName: string
  /** Куда вернуться после акта (уже проверен safeNextPath): карточка сотрудника. */
  returnTo?: string
  /** Часовой пояс компании — для времени показания трекера. */
  timezone?: string | null
}

const inputCls = 'w-full rounded-lg border border-border bg-card px-3 py-2.5 text-sm'
const sectionCls = 'rounded-2xl border border-border p-4'

export function VehicleReplaceWizard({
  orgId,
  employees,
  vehicles,
  fixedEmployeeId,
  fixedVehicleId,
  fixedReason,
  archivedVehicleId,
  performerName,
  returnTo,
  timezone,
}: VehicleReplaceWizardProps) {
  const { t, tf, tError, locale } = useI18n()
  const leave = useLeave()
  // fixed* приходят из query-параметров и могут не резолвиться в переданных
  // списках (сотрудник не is_driver/архивирован, машина архивная — реальный
  // путь: BreakdownDialog шлёт driverId = vehicle.assigned_employee_id, который
  // может оказаться не-водителем). Игнорируем нерезолвящийся id и показываем
  // селектор — иначе canSubmit никогда не станет true и экран станет тупиком.
  // reason='other' тоже не принимаем как фиксированный: без видимого поля
  // reasonNote его нечем заполнить, а без него отправка невозможна.
  const resolvedFixedEmployeeId =
    fixedEmployeeId && employees.some((e) => e.id === fixedEmployeeId) ? fixedEmployeeId : undefined
  const resolvedFixedVehicleId =
    fixedVehicleId && vehicles.some((v) => v.id === fixedVehicleId) ? fixedVehicleId : undefined
  const resolvedFixedReason = fixedReason && fixedReason !== 'other' ? fixedReason : undefined

  const [employeeId, setEmployeeId] = useState(resolvedFixedEmployeeId ?? '')
  const [reason, setReason] = useState<HandoverReason | ''>(resolvedFixedReason ?? '')
  const [reasonNote, setReasonNote] = useState('')
  const [vehicleId, setVehicleId] = useState(resolvedFixedVehicleId ?? '')
  // Согласие снять прежнего водителя — для КОНКРЕТНОЙ машины: выбрал другую — спросим снова.
  const [donorConfirmedFor, setDonorConfirmedFor] = useState<string | null>(null)

  const [oldInfo, setOldInfo] = useState<EmployeeCurrentVehicleInfo | null>(null)
  const [newInfo, setNewInfo] = useState<VehicleReplaceInfo | null>(null)
  const [oldLeg, setOldLeg] = useState<LegState>(EMPTY_LEG)
  const [newLeg, setNewLeg] = useState<LegState>(EMPTY_LEG)
  // Сверенные галочкой числа — у каждой ноги своё: типичная ошибка замены — числа,
  // перепутанные местами, и ловит её только сверка каждой ноги со своей машиной.
  const [oldOdometerConfirmed, setOldOdometerConfirmed] = useState<string | null>(null)
  const [newOdometerConfirmed, setNewOdometerConfirmed] = useState<string | null>(null)
  const [oldDamageChecked, setOldDamageChecked] = useState(false)
  const [newDamageChecked, setNewDamageChecked] = useState(false)
  const [oldDamageMarks, setOldDamageMarks] = useState<DamageMark[]>([])
  const [newDamageMarks, setNewDamageMarks] = useState<DamageMark[]>([])
  const [photoUploading, setPhotoUploading] = useState(false)
  const [signatureDataUrl, setSignatureDataUrl] = useState<string | null>(null)
  // Вторая подпись — кто машину выдал (25.09): акт без неё не уходит.
  const [companySignature, setCompanySignature] = useState<string | null>(null)
  const [companyName, setCompanyName] = useState(performerName)
  const [error, setError] = useState<string | null>(null)
  // Сервер отказал `odometer_unchanged` — поля причины открыты независимо от часов телефона.
  const [unchangedForced, setUnchangedForced] = useState(false)
  const [isPending, startTransition] = useTransition()

  const employee = employees.find((e) => e.id === employeeId) ?? null
  const vehicle = vehicles.find((v) => v.id === vehicleId) ?? null
  // «последняя передача 04.04.2026» или «последний осмотр 12.09.2026» — что было позже.
  const lastCheckText = (c: LastCheck) =>
    tf(c.kind === 'inspection' ? 'inspectionLastOn' : 'handoverLastOn', { date: formatDate(c.on, null, locale) })

  useEffect(() => {
    if (!employeeId) return
    let cancelled = false
    getEmployeeCurrentVehicle(employeeId).then((info) => {
      if (cancelled) return
      setOldInfo(info)
      // Старую машину сдаёт водитель (05.11): число из карточки не подставляем — его
      // подтверждали не глядя, и пробег водителя пропадал из аудита. Трекер — подставляем.
      setOldLeg((s) => ({
        ...s,
        odometerKm: info.vehicle ? initialOdometerValue(info.prefill, '', null, localToday()) : '',
      }))
    })
    return () => {
      cancelled = true
    }
  }, [employeeId])

  useEffect(() => {
    if (!vehicleId) return
    let cancelled = false
    getVehicleReplaceInfo(vehicleId).then((info) => {
      if (cancelled) return
      setNewInfo(info)
      // Занятую машину сдаёт её водитель (донор) — как и старую, без подстановки из карточки.
      // Свободная стояла на базе: подставляем последнее известное число.
      setNewLeg((s) => ({
        ...s,
        odometerKm: info.vehicle
          ? initialOdometerValue(info.prefill, info.occupantName ? '' : String(info.vehicle.current_odometer), null, localToday())
          : '',
      }))
    })
    return () => {
      cancelled = true
    }
  }, [vehicleId])

  // Ссылка «оформить осмотр» уводит на отдельную страницу в новой вкладке —
  // при возврате подтягиваем свежие метки повреждений, не трогая уже введённые
  // пробег/комментарий/фото.
  useEffect(() => {
    function refreshOpenMarks() {
      if (employeeId) {
        getEmployeeCurrentVehicle(employeeId).then((info) => {
          setOldInfo((prev) => (prev ? { ...prev, openMarks: info.openMarks } : info))
        })
      }
      if (vehicleId) {
        getVehicleReplaceInfo(vehicleId).then((info) => {
          setNewInfo((prev) => (prev ? { ...prev, openMarks: info.openMarks } : info))
        })
      }
    }
    window.addEventListener('focus', refreshOpenMarks)
    return () => window.removeEventListener('focus', refreshOpenMarks)
  }, [employeeId, vehicleId])

  async function addPhoto(target: 'old' | 'new', file: File) {
    setError(null)
    setPhotoUploading(true)
    try {
      // Превью — из сжатого JPEG: HEIC из галереи айфона Chrome не показывает.
      const blob = await compressImage(file)
      const path = await uploadDamageBlob(orgId, blob)
      const previewUrl = URL.createObjectURL(blob)
      if (target === 'old') setOldLeg((s) => ({ ...s, photos: [...s.photos, { path, previewUrl }] }))
      else setNewLeg((s) => ({ ...s, photos: [...s.photos, { path, previewUrl }] }))
    } catch {
      setError(t('saveFailed'))
    } finally {
      setPhotoUploading(false)
    }
  }

  function removePhoto(target: 'old' | 'new', path: string) {
    if (target === 'old') setOldLeg((s) => ({ ...s, photos: s.photos.filter((p) => p.path !== path) }))
    else setNewLeg((s) => ({ ...s, photos: s.photos.filter((p) => p.path !== path) }))
  }

  const hasOldVehicle = Boolean(oldInfo?.vehicle)
  // Ноль — пустое поле, а не показание: акт пишет точку журнала пробега, и «0 км»
  // становится показанием месяца — расход за месяц уже не посчитать (прод, 21.09).
  // Поле подставляется из карточки машины, а у новой там ноль: без этой проверки
  // «0» уезжало в журнал как измеренное число.
  const zeroReading = (v: string) => v.trim() !== '' && !(Math.round(Number(v)) > 0)
  const oldOdometerZero = hasOldVehicle && zeroReading(oldLeg.odometerKm)
  const newOdometerZero = zeroReading(newLeg.odometerKm)
  const oldOdometerUnconfirmed =
    hasOldVehicle &&
    actOdometerNeedsConfirm(oldLeg.odometerKm, oldInfo?.vehicle?.current_odometer) &&
    oldOdometerConfirmed !== oldLeg.odometerKm
  const newOdometerUnconfirmed =
    actOdometerNeedsConfirm(newLeg.odometerKm, newInfo?.vehicle?.current_odometer) &&
    newOdometerConfirmed !== newLeg.odometerKm
  const donorConfirmed = Boolean(vehicle?.occupantName) && donorConfirmedFor === vehicle?.id
  // Новую машину сдаёт донор — только тогда у её поля пробега свои правила (05.11).
  const newFromDriver = Boolean(newInfo?.occupantName)
  const oldReasonMissing =
    hasOldVehicle &&
    actOdometerReasonMissing(oldLeg.odometerKm, oldInfo?.lastOdometer, oldInfo?.prefill, oldLeg.unchangedReason, unchangedForced)
  const newReasonMissing =
    newFromDriver &&
    actOdometerReasonMissing(newLeg.odometerKm, newInfo?.lastOdometer, newInfo?.prefill, newLeg.unchangedReason, unchangedForced)
  const canSubmit = Boolean(
    employee &&
      (!vehicle?.occupantName || donorConfirmed) &&
      reason &&
      (reason !== 'other' || reasonNote.trim()) &&
      vehicle &&
      newInfo?.vehicle &&
      newLeg.odometerKm &&
      !newOdometerZero &&
      !newOdometerUnconfirmed &&
      !newReasonMissing &&
      (!hasOldVehicle || (oldLeg.odometerKm && !oldOdometerZero && !oldOdometerUnconfirmed && !oldReasonMissing)) &&
      signatureDataUrl &&
      companySignature &&
      companyName.trim(),
  )

  function submit() {
    if (!employee || !vehicle || !reason || !signatureDataUrl || !companySignature) return
    if (reason === 'other' && !reasonNote.trim()) return
    setError(null)
    startTransition(async () => {
      const result = await replaceDriverVehicle(employee.id, {
        reason,
        reasonNote: reason === 'other' ? reasonNote.trim() : null,
        newVehicleId: vehicle.id,
        oldVehicle: oldInfo?.vehicle
          ? {
              odometerKm: Number(oldLeg.odometerKm),
              note: oldLeg.note.trim() || null,
              photos: oldLeg.photos.map((p): HandoverPhotoInput => ({ photoPath: p.path })),
              newMarks: oldDamageMarks,
              trackerToken: oldInfo.prefill?.token,
              trackerFilled: filledFlag(oldInfo.prefill, oldLeg.odometerKm),
              unchangedReason: oldLeg.unchangedReason.trim() || null,
            }
          : null,
        newVehicle: {
          odometerKm: Number(newLeg.odometerKm),
          note: newLeg.note.trim() || null,
          photos: newLeg.photos.map((p): HandoverPhotoInput => ({ photoPath: p.path })),
          newMarks: newDamageMarks,
          trackerToken: newInfo?.prefill?.token,
          trackerFilled: filledFlag(newInfo?.prefill, newLeg.odometerKm),
          unchangedReason: newFromDriver ? newLeg.unchangedReason.trim() || null : null,
        },
        signature: { name: employee.full_name, dataUrl: signatureDataUrl },
        companySignature: { name: companyName.trim(), dataUrl: companySignature },
        donorConfirmed,
        archivedVehicleId,
      })
      if (result.success) {
        // Открытый ремонт удержал статус — об этом скажет карточка машины, туда и ведём
        // даже из карточки сотрудника; иначе — туда, откуда пришли.
        // Акт подписан — мастер уходит из истории (17.10): с push «Назад» с карточки снова
        // открывал подписанный акт. Удержанный статус — карточка машины вместо мастера.
        // Под мастером карточка этой машины — шаг назад и она же с отметкой (с to было бы
        // «карточка, карточка?held=1», первое «назад» на месте); пришли из карточки
        // сотрудника — она остаётся в истории, а карточка машины встаёт вместо мастера.
        const dfzPath = dfzLeavePath(vehicle.id, result)
        const noticePath = noticeLeavePath(vehicle.id, result)
        if (dfzPath) leave.returnTo(dfzPath, { maxSteps: 1 })
        else if (noticePath) leave.returnTo(noticePath, { maxSteps: 1 })
        else leave.back(returnTo ?? `/fleet/${vehicle.id}`, { refresh: true })
      } else {
        // Сервер называет причину кодом (пустой одометр, занятая машина, архив) —
        // показываем её, а не общее «не сохранилось»: иначе человек чинит наугад.
        // Пробег не менялся, а причины нет: открываем поле причины у пробега, подписи остаются.
        if (result.error === 'odometer_unchanged') setUnchangedForced(true)
        setError(result.error ? tError(result.error) : t('handoverSaveError'))
      }
    })
  }

  const vehicleOptions: ComboboxOption[] = vehicles
    .filter((v) => v.id !== oldInfo?.vehicle?.id)
    .sort((a, b) => comparePlates(a.plate_number, b.plate_number))
    .map((v) => ({
      value: v.id,
      // Госномер и модель: внутренний номер парка в передачах не показываем и не ищем (23.10).
      label: `${v.plate_number} · ${v.make} ${v.model}`,
      searchText: `${v.plate_number} ${v.make} ${v.model}`.toLowerCase(),
      // Даты последней проверки в списке нет (решение владельца 24.10): она в скобках у
      // выбранной машины, где рядом схема повреждений.
      hint: v.occupantName
        ? `${t('replaceOccupiedBy')}: ${v.occupantName}${v.occupantAway ? ` · ${v.occupantAway}` : ''}`
        : undefined,
    }))

  return (
    <div className="space-y-4">
      {/* Сначала машина, на которую меняем, потом кто её получает (решение владельца 08.10). */}
      {!resolvedFixedVehicleId && (
        <div className={sectionCls}>
          <label className="mb-1 block text-sm font-semibold">{t('replaceStepNewVehicle')}</label>
          {vehicleOptions.length === 0 && <p className="mb-1 text-sm text-muted-foreground">{t('emptyNoVehiclesHint')}</p>}
          <Combobox
            options={vehicleOptions}
            value={vehicleId}
            onChange={setVehicleId}
            placeholder={t('repairVehicleSearch')}
          />
          {/* Машина занята (05.10): прежний водитель сдаёт её отдельным актом с подписью
              фирмы, и только после явного согласия — не мелкой серой строкой, как раньше. */}
          {vehicle?.occupantName && (
            <div className="mt-2 rounded-xl border border-warning/40 bg-warning/10 p-3 text-sm">
              <p>{tf('replaceDonorWarning', { name: vehicle.occupantName })}</p>
              <label className="mt-2 flex min-h-11 cursor-pointer items-center gap-3 font-medium">
                <input
                  type="checkbox"
                  checked={donorConfirmed}
                  onChange={(e) => setDonorConfirmedFor(e.target.checked ? vehicle.id : null)}
                  className="size-5 shrink-0 accent-blue-600"
                />
                {tf('replaceDonorConfirm', { name: vehicle.occupantName })}
              </label>
            </div>
          )}
        </div>
      )}

      {!resolvedFixedEmployeeId && (
        <div className={sectionCls}>
          <label className="mb-1 block text-sm font-semibold">{t('replaceStepDriver')}</label>
          {employees.length === 0 && <p className="mb-1 text-sm text-muted-foreground">{t('emptyNoEmployeesHint')}</p>}
          <select value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} className={inputCls}>
            <option value="">—</option>
            {employees.map((e) => (
              // Машину выбирают первой (08.10): её нынешнему водителю менять не на что —
              // это его же машина, и сервер такую замену отклонит.
              <option key={e.id} value={e.id} disabled={e.id === vehicle?.occupantId}>
                {e.full_name}
                {e.currentVehiclePlate ? ` — ${e.currentVehiclePlate}` : ''}
              </option>
            ))}
          </select>
        </div>
      )}

      {!resolvedFixedReason && (
        <div className={sectionCls}>
          <label className="mb-1 block text-sm font-semibold">{t('replaceStepReason')}</label>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value as HandoverReason)}
            className={inputCls}
          >
            <option value="">—</option>
            {REASON_OPTIONS.map((r) => (
              <option key={r.value} value={r.value}>
                {t(r.labelKey)}
              </option>
            ))}
          </select>
          {reason === 'other' && (
            <input
              type="text"
              value={reasonNote}
              onChange={(e) => setReasonNote(e.target.value)}
              placeholder={t('replaceReasonOtherPlaceholder')}
              maxLength={500}
              className={`${inputCls} mt-2`}
            />
          )}
        </div>
      )}

      {oldInfo?.vehicle && (
        <div className={sectionCls}>
          <h3 className="mb-2 text-sm font-semibold">
            {t('replaceOldVehicleCard')} — {oldInfo.vehicle.plate_number}
            {/* Дата последней передачи — в скобках у машины, не в списке водителей (23.10). */}
            {employee?.lastCheck && (
              <span className="font-normal text-muted-foreground"> ({lastCheckText(employee.lastCheck)})</span>
            )}
          </h3>
          {oldDamageChecked || oldDamageMarks.length > 0 ? (
            <>
              <MarksList marks={oldInfo.openMarks} readonly />
              <DamageMarksEditor
                plateNumber={oldInfo.vehicle.plate_number}
                marks={oldDamageMarks}
                onChange={setOldDamageMarks}
                existingMarks={oldInfo.openMarks}
              />
            </>
          ) : (
            <>
              <DamageMarksEditor marks={oldInfo.openMarks} readonly withList={false} plateNumber={oldInfo.vehicle.plate_number} />
              <MarksList marks={oldInfo.openMarks} readonly />
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={oldDamageChecked}
                  onChange={(e) => setOldDamageChecked(e.target.checked)}
                />
                {t('replaceDamageFoundLabel')}
              </label>
            </>
          )}
          <a
            href={`/fleet/${oldInfo.vehicle.id}/damage?add=1`}
            target="_blank"
            rel="noopener"
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent"
          >
            <AppIcon name="warn" className="size-3.5" />
            {t('replaceAddDamageLink')}
          </a>
          <label className="mb-1 mt-3 block text-sm text-muted-foreground">{t('handoverOdometerLabel')}</label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={oldLeg.odometerKm}
            onChange={(e) => setOldLeg((s) => ({ ...s, odometerKm: e.target.value }))}
            className={`${inputCls} ${oldOdometerZero ? '' : 'mb-3'}`}
          />
          {/* Кнопка гаснет — причина обязана стоять рядом с полем, иначе человек
              ищет, чего ещё не хватает, и жмёт «Сохранить» снова. */}
          {oldOdometerZero && (
            <p role="alert" className="mb-3 mt-1 text-xs text-danger">
              {t('odoZeroReading')}
            </p>
          )}
          <ActOdometerUnchanged
            km={oldLeg.odometerKm}
            last={oldInfo.lastOdometer}
            currentOdometer={oldInfo.vehicle.current_odometer}
            prefill={oldInfo.prefill}
            reason={oldLeg.unchangedReason}
            onReason={(r) => setOldLeg((s) => ({ ...s, unchangedReason: r }))}
            forced={unchangedForced}
            timezone={timezone}
          />
          <TrackerOdometerNote
            prefill={oldInfo?.prefill}
            value={oldLeg.odometerKm}
            currentOdometer={oldInfo?.vehicle?.current_odometer ?? 0}
            eventDate={null}
            today={localToday()}
            timezone={timezone}
          />
          <ActOdometerWarning
            km={oldLeg.odometerKm}
            current={oldInfo?.vehicle?.current_odometer}
            confirmedFor={oldOdometerConfirmed}
            onConfirm={setOldOdometerConfirmed}
          />
          <label className="mb-1 block text-sm text-muted-foreground">{t('comment')}</label>
          <textarea
            value={oldLeg.note}
            onChange={(e) => setOldLeg((s) => ({ ...s, note: e.target.value }))}
            rows={2}
            placeholder={t('handoverNotePh')}
            className={`${inputCls} mb-3`}
          />
          <PhotoPicker
            photos={oldLeg.photos}
            uploading={photoUploading}
            onAdd={(f) => addPhoto('old', f)}
            onRemove={(p) => removePhoto('old', p)}
          />
        </div>
      )}

      {vehicleId && newInfo?.vehicle && (
        <div className={sectionCls}>
          <h3 className="mb-2 text-sm font-semibold">
            {t('replaceNewVehicleCard')} — {newInfo.vehicle.plate_number}
            {vehicle?.lastCheck && (
              <span className="font-normal text-muted-foreground"> ({lastCheckText(vehicle.lastCheck)})</span>
            )}
          </h3>
          {newDamageChecked || newDamageMarks.length > 0 ? (
            <>
              <MarksList marks={newInfo.openMarks} readonly />
              <DamageMarksEditor
                plateNumber={newInfo.vehicle.plate_number}
                marks={newDamageMarks}
                onChange={setNewDamageMarks}
                existingMarks={newInfo.openMarks}
              />
            </>
          ) : (
            <>
              <DamageMarksEditor marks={newInfo.openMarks} readonly withList={false} plateNumber={newInfo.vehicle.plate_number} />
              <MarksList marks={newInfo.openMarks} readonly />
              <label className="mt-2 flex items-center gap-2 text-sm">
                <input
                  type="checkbox"
                  checked={newDamageChecked}
                  onChange={(e) => setNewDamageChecked(e.target.checked)}
                />
                {t('replaceDamageFoundLabel')}
              </label>
            </>
          )}
          <a
            href={`/fleet/${newInfo.vehicle.id}/damage?add=1`}
            target="_blank"
            rel="noopener"
            className="mt-2 inline-flex items-center gap-1 text-xs font-medium text-accent"
          >
            <AppIcon name="warn" className="size-3.5" />
            {t('replaceAddDamageLink')}
          </a>
          <label className="mb-1 mt-3 block text-sm text-muted-foreground">{t('handoverOdometerLabel')}</label>
          <input
            type="number"
            inputMode="numeric"
            min={1}
            value={newLeg.odometerKm}
            onChange={(e) => setNewLeg((s) => ({ ...s, odometerKm: e.target.value }))}
            className={`${inputCls} ${newOdometerZero ? '' : 'mb-3'}`}
          />
          {newOdometerZero && (
            <p role="alert" className="mb-3 mt-1 text-xs text-danger">
              {t('odoZeroReading')}
            </p>
          )}
          {newFromDriver && (
            <ActOdometerUnchanged
              km={newLeg.odometerKm}
              last={newInfo.lastOdometer}
              currentOdometer={newInfo.vehicle.current_odometer}
              prefill={newInfo.prefill}
              reason={newLeg.unchangedReason}
              onReason={(r) => setNewLeg((s) => ({ ...s, unchangedReason: r }))}
              forced={unchangedForced}
              timezone={timezone}
            />
          )}
          <TrackerOdometerNote
            prefill={newInfo?.prefill}
            value={newLeg.odometerKm}
            currentOdometer={newInfo?.vehicle?.current_odometer ?? 0}
            eventDate={null}
            today={localToday()}
            timezone={timezone}
          />
          <ActOdometerWarning
            km={newLeg.odometerKm}
            current={newInfo?.vehicle?.current_odometer}
            confirmedFor={newOdometerConfirmed}
            onConfirm={setNewOdometerConfirmed}
          />
          <label className="mb-1 block text-sm text-muted-foreground">{t('comment')}</label>
          <textarea
            value={newLeg.note}
            onChange={(e) => setNewLeg((s) => ({ ...s, note: e.target.value }))}
            rows={2}
            placeholder={t('handoverNotePh')}
            className={`${inputCls} mb-3`}
          />
          <PhotoPicker
            photos={newLeg.photos}
            uploading={photoUploading}
            onAdd={(f) => addPhoto('new', f)}
            onRemove={(p) => removePhoto('new', p)}
          />
        </div>
      )}

      {vehicleId && newInfo?.vehicle && employee && (
        <div className={sectionCls}>
          <h3 className="mb-1 text-sm font-semibold">{t('handoverStepSignatures')}</h3>
          <p className="mb-3 text-sm text-muted-foreground">{t('replaceSignHint')}</p>
          <div className="mb-1 flex items-center justify-between text-sm">
            <b>
              {t('handoverRoleDriver')}: {employee.full_name}
            </b>
            {signatureDataUrl && <span className="text-xs font-semibold text-success">✓ {t('dmgSigned')}</span>}
          </div>
          <SignaturePad value={signatureDataUrl} onChange={setSignatureDataUrl} />

          <div className="mb-1 mt-4 flex items-center justify-between text-sm">
            <b>{t('handoverRoleCompany')}</b>
            {companySignature && <span className="text-xs font-semibold text-success">✓ {t('dmgSigned')}</span>}
          </div>
          <input
            type="text"
            value={companyName}
            onChange={(e) => setCompanyName(e.target.value)}
            aria-label={t('handoverRoleCompany')}
            placeholder={t('handoverCompanyNamePh')}
            className={`${inputCls} mb-2`}
          />
          <SignaturePad value={companySignature} onChange={setCompanySignature} />
          {/* Профиль без имени (владелец по приглашению платформы) — кнопка молча серая; говорим, чего не хватает. */}
          {!companyName.trim() && <p className="mt-2 text-xs text-warning">{t('handoverCompanyNameMissing')}</p>}
        </div>
      )}

      {error && <p className="text-sm text-danger">{error}</p>}

      <button
        type="button"
        onClick={submit}
        disabled={!canSubmit || isPending}
        className="w-full rounded-md bg-accent px-4 py-3 text-sm font-medium text-accent-foreground disabled:opacity-50"
      >
        {isPending ? t('handoverSaving') : `${t('handoverFinish')} ✓`}
      </button>
    </div>
  )
}
