// Серверная (I/O), но НЕ "use server": вызывается изнутри уже проверенных
// экшенов ремонта. Экспорт из файла "use server" становится публичным action-id
// без гарда — тот же довод, что в `fleet/assignment-server.ts`.
//
// ПОСЛЕ 247/248 ЭТОТ ФАЙЛ БОЛЬШЕ НИЧЕГО НЕ ДВИГАЕТ. Точки отсчёта пунктов регламента
// теперь двигает база внутри `repair_set_stage` / `repair_record_done` / `repair_update`
// / `repair_delete` (строки `repair_service_resets`, снимок точки на каждый пункт, откат
// только если точку с тех пор не сдвинул другой ремонт). Колонки `repairs.service_item_id`
// и `repairs.service_point_before`, на которых стояла вся прежняя логика, удалены в 247,
// а клиентская запись в `repairs` закрыта — вернуть точку отсюда нельзя.
//
// Файл оставлен ровно до Задачи 11 плана (удаление `actions/maintenance.ts`): тот ещё
// импортирует эти имена. Не звать из нового кода. Ручные точки (`setServicePoint`,
// `setServicePointSkipped` в `actions/service-plan.ts`) этого файла не используют и
// работают как раньше.
import type { createClient } from "@/lib/supabase/server";
import type { RepairPointState } from "@/lib/workshop/service-plan";
import type { ServicePointSnapshot } from "@/types/database";

type Supabase = Awaited<ReturnType<typeof createClient>>;

/** @deprecated Колонок service_item_id / service_point_before в repairs больше нет (247). */
export const REPAIR_POINT_COLUMNS = "id, vehicle_id, status, odometer, occurred_on";

/** @deprecated См. шапку файла: ремонт больше не несёт пункт регламента и снимок точки. */
export interface RepairPointRow extends RepairPointState {
  id: string;
  vehicle_id: string;
  service_point_before: ServicePointSnapshot | null;
  /** Необязательное: объекты `after` в экшенах собираются без него. */
  is_service?: boolean;
}

/**
 * @deprecated Ничего не делает (см. шапку файла): точки двигает база в функциях ремонта.
 * Оставлено, пока устаревший `actions/maintenance.ts` не удалён (Задача 11).
 */
export async function syncRepairServicePoint(
  _supabase: Supabase,
  _orgId: string,
  _companyId: string,
  _before: RepairPointRow | null,
  _after: RepairPointRow | null,
): Promise<void> {}
