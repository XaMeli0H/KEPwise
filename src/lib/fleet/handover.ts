// Чистая логика передачи автомобиля: какая подпись обязательна на одну
// handover-запись. Без I/O — используется и клиентом, и server action.

import type { HandoverSignatureRole } from '@/types/vehicle-handover'

/**
 * Ровно одна обязательная роль на запись: driver_to, если машину кто-то
 * принимает (to задан), иначе driver_from (возврат на базу, принимающего
 * нет). Оба null — невозможный случай, отсекается constraint'ом в БД.
 */
export function requiredHandoverSignatureRole(toEmployeeId: string | null): HandoverSignatureRole {
  return toEmployeeId ? 'driver_to' : 'driver_from'
}

/** Направление одной «ноги»: машина уходит водителю или возвращается на базу. */
export type HandoverMode = 'issue' | 'return'

/**
 * Роли подписей для одной «ноги». Водитель расписывается по направлению:
 * принимает машину — driver_to, сдаёт — driver_from. Представитель фирмы всегда
 * company: он не сторона движения машины, а свидетель передачи с её стороны.
 */
export function handoverSignatureRoles(mode: HandoverMode): {
  driver: HandoverSignatureRole
  company: 'company'
} {
  return { driver: mode === 'issue' ? 'driver_to' : 'driver_from', company: 'company' }
}

/**
 * Фото на одну «ногу» передачи. Общий потолок для мастера и сервера: с галереей (05.10)
 * пятнадцать снимков выбирались одним касанием, загружались, а отказ приходил только
 * на «Сохранить», после подписей, общим «Ошибка» (QA 05.10, U1).
 */
export const HANDOVER_MAX_PHOTOS = 12

export type ReplacementLeg = {
  kind: 'return_own' | 'donor_return' | 'receive'
  vehicleId: string
  from: string | null
  to: string | null
  /** Водитель расписывается на этой ноге. У акта сдачи донора — нет: его на месте нет. */
  driverSigns: boolean
  /** Точка журнала пробега. Одна на машину за замену — иначе показание задвоится. */
  recordOdometer: boolean
}

/**
 * Порядок «ног» замены машины (05.10, владелец: «поменял на себя машину без забора»).
 * Сначала водитель сдаёт свою машину (иначе уникальный индекс «один водитель — одна
 * машина» не даст взять новую). Если новая занята — прежний водитель («донор») сдаёт её
 * отдельным актом: с пробегом приёма и подписью фирмы, без своей подписи. До 05.10 он
 * снимался молча, и в его истории и в «Передачах» машины не было ни строки о сдаче.
 * Приём после этого идёт с базы.
 */
export function replacementLegs(p: {
  employeeId: string
  currentVehicleId: string | null
  targetVehicleId: string
  donorId: string | null
}): ReplacementLeg[] {
  const legs: ReplacementLeg[] = []
  if (p.currentVehicleId) {
    legs.push({ kind: 'return_own', vehicleId: p.currentVehicleId, from: p.employeeId, to: null, driverSigns: true, recordOdometer: true })
  }
  if (p.donorId) {
    legs.push({ kind: 'donor_return', vehicleId: p.targetVehicleId, from: p.donorId, to: null, driverSigns: false, recordOdometer: false })
  }
  legs.push({ kind: 'receive', vehicleId: p.targetVehicleId, from: null, to: p.employeeId, driverSigns: true, recordOdometer: true })
  return legs
}
