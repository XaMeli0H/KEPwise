// Проверка принадлежности referenced-строки организации перед вставкой дочерней.
//
// RLS `with check` валидирует только `organization_id` самой вставляемой строки,
// но НЕ то, что клиентский `vehicle_id`/`employee_id`/`repair_id` действительно
// принадлежит этой организации. Без проверки можно привязать дочернюю запись к
// чужому/несуществующему id (целостность). Здесь подтверждаем родителя в орг.
import type { createClient } from "@/lib/supabase/server";
import { ActionError } from "./action-error";

type Db = Awaited<ReturnType<typeof createClient>>;

export async function assertOwned(
  supabase: Db,
  table: string,
  id: string | null | undefined,
  orgId: string,
  errorCode = `${table}_not_found`,
): Promise<void> {
  if (!id) return; // необязательная ссылка (напр. driver_id = null) — пропускаем
  const { data } = await supabase
    .from(table)
    .select("id")
    .eq("id", id)
    .eq("organization_id", orgId)
    .maybeSingle();
  // ActionError: код доходит до клиента и в прод-сборке (Next стирает message).
  if (!data) throw new ActionError(errorCode);
}
