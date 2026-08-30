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
