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
