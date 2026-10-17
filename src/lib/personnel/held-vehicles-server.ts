// Машины, закреплённые за сотрудником, — для правила «уволить можно только
// после возврата машины» (решение владельца 17.10).
//
// Машина уходит от водителя только актом: «Возврат машины» (/fleet/handover?
// mode=return) или «Замена машины». Раньше увольнение снимало её молча
// (`releaseEmployeeHoldings`), и у машины не оставалось ни акта сдачи, ни
// показания одометра, ни снимка повреждений на день ухода — ровно то, что нужно,
// когда через месяц всплывает вмятина или штраф. Теперь увольнение «сегодня»
// отказывает, пока за человеком числится машина; назначенное — ждёт возврата и
// не уходит в архив ночью; откат импорта такого человека не архивирует.
//
// ПОЧЕМУ СЕРВИСНЫЙ КЛИЕНТ. Увольняет и кадровик без права на автопарк, а
// `vehicles` читается по праву fleet: клиентом вызывающего RLS вернул бы ноль
// строк без ошибки — «машин нет», — и правило молча не сработало бы. Поэтому
// только `createAdminClient()` и только после гарда вызывающего экшена (или из
// ночной задачи), и запрос узкий: эта организация, этот сотрудник, только
// госномер.
//
// Архивные машины не считаем: архив машины снимает водителя сам (`archiveVehicle`),
// а старая строка с забытым водителем не должна запирать увольнение — акт возврата
// для архивной машины не оформить.
import type { createAdminClient } from "@/lib/supabase/admin";

type AdminClient = ReturnType<typeof createAdminClient>;

export interface HeldVehicles {
  /** Госномера (или номер парка, если госномера нет), по номеру парка. */
  plates: string[];
  /** Не прочитали. Вызывающий НЕ считает это «машин нет». */
  error: string | null;
}

export async function vehiclesHeldBy(db: AdminClient, orgId: string, employeeId: string): Promise<HeldVehicles> {
  const { data, error } = await db
    .from("vehicles")
    .select("id, plate_number, fleet_number")
    .eq("organization_id", orgId)
    .eq("assigned_employee_id", employeeId)
    .eq("is_archived", false)
    .order("fleet_number");
  if (error) return { plates: [], error: error.message };
  const rows = (data ?? []) as { plate_number: string | null; fleet_number: string | number | null }[];
  return {
    plates: rows.map((v) => (v.plate_number?.trim() ? v.plate_number.trim() : String(v.fleet_number ?? "?"))),
    error: null,
  };
}

/** Код отказа увольнения с госномером в детали — экран подставит его в `{n}`. */
export function returnVehicleFirstError(plates: readonly string[]): string {
  return `errDismissReturnVehicle:${plates.join(", ")}`;
}
