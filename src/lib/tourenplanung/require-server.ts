// src/lib/tourenplanung/require-server.ts — гард правки «Планировки туров».
//
// Не "use server": экспорт из файла "use server" становится конечной точкой,
// доступной клиенту, и вернул бы ему сессию. Отсюда гард берут действия доски
// (src/lib/actions/tourenplanung.ts) и плана курьеров (courier-plan.ts).
//
// Право «изменять» модуля scheduling, как у отпусков; подписку в «только чтение»
// и общий вид «Все локации» закрывает canEditModule. Второй слой — политики
// таблиц (135, 245): вставка и отмена требуют того же права в базе.
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { canEditModule, getSessionContext, hasOrgContext, type OrgSessionContext, refuseEdit } from "@/lib/auth/session";

export async function requirePlanEdit(): Promise<OrgSessionContext> {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "scheduling")) throw refuseEdit(session);
  return session;
}
