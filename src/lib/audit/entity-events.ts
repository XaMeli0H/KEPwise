// src/lib/audit/entity-events.ts — события ОДНОГО объекта для экранов не-админов.
//
// С 197 таблицу `audit_log` читают только админы фирмы (решение владельца 28.09):
// там смены прав, почты входа и следы больничных. Экранам, которым журнал нужен
// обычному сотруднику (история штрафа и ДТП, переезды машины и сотрудника,
// плашка «топливо обнулено»), журнал отдаёт
// функция базы `audit_entity_events`: она сама проверяет право модуля объекта
// и отдаёт только его события. Прямой `.from("audit_log").select` под сессией
// человека у не-админа теперь молча вернёт ноль строк — поэтому только сюда
// (сторож — `src/lib/qa/audit-log-read.test.ts`).
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

export type EntityEvent = { id: string; action: string; created_at: string; payload: unknown };

/**
 * Какие объекты открыты не-админу — зеркало CASE в функции базы (197):
 * жалоба и требование Warenschaden — `claims`; штраф и ДТП — `incidents`, объект обязан лежать в текущей локации, а события
 * ищутся по всей компании (после переезда машины они в журнале старой локации);
 * переезд машины — `fleet` или `maintenance`; переезд сотрудника — `hr` или
 * `fleet`; назначенное увольнение — `hr`; обнуление топлива — `fuel`.
 * Провайдер проходит только с активной сессией поддержки.
 */
export type EntityEventScope =
  | { entityType: "fine" | "accident" | "complaint" | "warenschaden"; entityId: string; action?: string }
  | { entityType: "vehicle"; entityId: string; action: "moved_location" }
  | { entityType: "employee"; entityId: string; action: "moved_location" | "dismissal_scheduled" }
  | { entityType: "fuel"; entityId?: null; action: "fuel_reset" };

export async function readEntityEvents(
  supabase: Db,
  orgId: string,
  scope: EntityEventScope,
  limit = 50,
): Promise<{ data: EntityEvent[]; error: { message: string } | null }> {
  const { data, error } = await supabase.rpc("audit_entity_events", {
    p_org: orgId,
    p_entity_type: scope.entityType,
    p_entity_id: scope.entityId ?? null,
    p_action: scope.action ?? null,
    p_limit: limit,
  });
  return { data: ((data as EntityEvent[] | null) ?? []), error: error ? { message: error.message } : null };
}
