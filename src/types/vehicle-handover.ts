// Типы для замены автомобиля водителю (Fahrzeugwechsel).
//
// Ручной файл вне database.ts — по образцу src/types/vehicle-inspection.ts:
// vehicle_handovers и связанные таблицы пока не покрыты генерацией типов.

import type { DamageMark } from './vehicle-inspection'

/**
 * Роли подписей на акте. `company` — представитель фирмы: при выдаче он машину
 * отдаёт, при возврате принимает, и в обоих случаях подписывает как сторона
 * фирмы, а не как участник движения машины.
 */
export const HANDOVER_SIGNATURE_ROLES = ['driver_from', 'driver_to', 'company'] as const

export type HandoverSignatureRole = (typeof HANDOVER_SIGNATURE_ROLES)[number]

export type HandoverReason =
  | 'breakdown'
  | 'accident'
  | 'scheduled'
  | 'reassignment'
  | 'archive_replacement'
  | 'other'

/**
 * Свободное фото акта: клиент уже сжал и загрузил его в Storage (тем же путём,
 * что и фото повреждений — uploadDamagePhoto), сюда попадает только путь.
 */
export interface HandoverPhotoInput {
  photoPath: string
  note?: string | null
}

/** Данные по одной машине: возврат старой ИЛИ приёмка новой. */
export interface HandoverVehicleLegInput {
  odometerKm: number
  note: string | null
  photos?: HandoverPhotoInput[]
  /**
   * Новые повреждения, отмеченные прямо в мастере замены. Фиксируются лёгкой
   * записью осмотра с ОДНОЙ подписью (та же, что и у акта передачи, роль
   * driver) — без второй подписи «проверяющего» и без виновника/оценки
   * ремонта. Для таких случаев остаётся отдельная страница /fleet/[id]/damage.
   */
  newMarks?: DamageMark[]
  /** Подписанный снимок показания трекера и признак «в поле осталось число трекера». */
  trackerToken?: string | null
  trackerFilled?: boolean
  /**
   * Почему пробег не изменился (05.11): машину сдаёт водитель, а число то же, что и
   * больше суток назад. Без причины такой акт сервер отклоняет `odometer_unchanged`.
   */
  unchangedReason?: string | null
  /**
   * На сколько км вырос пробег, когда причина нужна (0 — не изменился, 1–19 — почти не
   * изменился; решение владельца №608). Ставит только сервер при проверке акта —
   * присланное клиентом перезаписывается.
   */
  unchangedGrowthKm?: number | null
}

/** Полный черновик «Замены авто», отправляется одним server action. */
export interface ReplaceDriverVehiclePayload {
  reason: HandoverReason
  /** Только для reason='other': свой текст причины. */
  reasonNote?: string | null
  newVehicleId: string
  /** null, если у водителя не было машины (первая выдача). */
  oldVehicle: HandoverVehicleLegInput | null
  newVehicle: HandoverVehicleLegInput
  /** Одна подпись водителя А — покрывает и возврат, и приёмку. */
  signature: { name: string; dataUrl: string }
  /**
   * Подпись стороны фирмы — кто машину выдал и принял. Обязательна с 25.09:
   * на акте расписываются обе стороны, иначе замена держится на слове водителя.
   * Одна подпись на обе ноги, как и у водителя.
   */
  companySignature: { name: string; dataUrl: string }
  /** Только для reason='archive_replacement': какую архивную машину подтверждаем. */
  archivedVehicleId?: string
  /**
   * Новая машина занята — человек явно согласился снять прежнего водителя (05.10).
   * Без согласия сервер откажет `donor_not_confirmed`: машину могли занять, пока мастер был открыт.
   */
  donorConfirmed?: boolean
}

export interface ReplaceDriverVehicleResult {
  success: boolean
  oldHandoverId?: string
  newHandoverId?: string
  /** Статус новой машины не сменился: его держит открытый ремонт (акт при этом проведён). */
  statusHeld?: boolean
  /** Акт выдачи закрыл столько открытых ремонтов машины (292). */
  repairsClosed?: number
  /** У машины активен Digitaler Fahrzeugschein — мастер ведёт к его блоку на карточке. */
  dfzActive?: boolean
  error?: string
}

export interface VehicleHandoverRow {
  id: string
  vehicle_id: string
  from_employee_id: string | null
  to_employee_id: string | null
  odometer_km: number
  note: string | null
  reason: HandoverReason
  reason_note: string | null
  /** Итоговый уровень бака — то, что подтвердил человек. */
  fuel_percent: number | null
  fuel_liters: number | null
  /** Откуда взяты пробег и топливо. */
  reading_source: 'telematics' | 'manual' | 'mixed' | null
  /** Что сказал трекер — хранится отдельно, правка человека его не стирает.
   *  Показание одометра сюда НЕ дублируется: пробег живёт в журнале
   *  `vehicle_odometer_entries`, а в акте — собственное `odometer_km` (160). */
  telematics_fuel_percent: number | null
  telematics_fuel_liters: number | null
  /** Счётчик расхода с шины на момент передачи — точная основа аудита. */
  telematics_fuel_used_liters: number | null
  telematics_at: string | null
  status: 'draft' | 'submitted'
  created_by: string | null
  created_at: string
  submitted_at: string | null
  /** Назначение водителя по акту (265): пишет только vehicle_assign_by_handover / vehicle_revert_handover. */
  assignment_applied_at?: string | null
  assignment_previous_employee_id?: string | null
  assignment_reverted_at?: string | null
}

export interface VehicleHandoverSignatureRow {
  id: string
  handover_id: string
  role: HandoverSignatureRole
  signer_employee_id: string | null
  signer_name: string
  signature_path: string
  signed_at: string
}

export interface VehicleHandoverPhotoRow {
  id: string
  handover_id: string
  photo_path: string
  note: string | null
  created_at: string
}

/** Режим передачи: машина уходит водителю или возвращается на базу. */
export type HandoverMode = 'issue' | 'return'

/** Черновик «Выдать авто» / «Забрать авто», отправляется одним server action. */
export interface HandoverVehiclePayload {
  mode: HandoverMode
  employeeId: string
  vehicleId: string
  reason: HandoverReason
  reasonNote?: string | null
  leg: HandoverVehicleLegInput
  driverSignature: { name: string; dataUrl: string }
  /**
   * Подпись стороны фирмы. До 25.09 была необязательной («водитель забирает
   * машину один»); пилотная фирма попросила две подписи на каждом акте — кто
   * выдал или принял, расписывается вместе с водителем.
   */
  companySignature: { name: string; dataUrl: string }
}

export interface HandoverVehicleResult {
  success: boolean
  handoverId?: string
  /** Статус машины не сменился: его держит открытый ремонт (акт при этом проведён). */
  statusHeld?: boolean
  /** Акт выдачи закрыл столько открытых ремонтов машины (292). */
  repairsClosed?: number
  /** У машины активен Digitaler Fahrzeugschein — мастер ведёт к его блоку на карточке. */
  dfzActive?: boolean
  error?: string
}
