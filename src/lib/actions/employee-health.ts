"use server";

// Schwerbehinderung сотрудника (215) — данные ст. 9 DSGVO. Отдельное действие,
// а не поле общей формы карточки: карточку правит и `fleet: edit`, и через
// saveEmployeeCard он мог бы записать это поле в обход (спек 01.10, «Карточка»).
//
// Права: только «Кадры: изменять» (админ фирмы и владелец его имеют, read-only
// подписка его снимает — canEditModule). Провайдер — никогда, и в режиме
// поддержки тоже: политика таблицы его отрезает, здесь — тем же правилом, чтобы
// отказ был словами, а не нулём строк.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "./explain-error";
import { createClient } from "@/lib/supabase/server";
import { recordAuditEvent } from "@/lib/audit/log";
import { canEditModule, getSessionContext, hasOrgContext, refuseEdit } from "@/lib/auth/session";

export async function setSevereDisability(employeeId: string, value: boolean | null): Promise<void> {
  const session = await getSessionContext();
  // Провайдер — первым: без членства он иначе получил бы «Unauthorized», а
  // ответ здесь один — «закрыто для поставщика», в любом режиме.
  if (session?.isPlatformAdmin) throw new ActionError("forbidden");
  if (!hasOrgContext(session)) throw new ActionError("Unauthorized");
  if (!canEditModule(session, "hr")) throw refuseEdit(session, "forbidden");
  // Действие зовут и мимо формы: всё, что не true/false, — «не указано».
  const next = value === true || value === false ? value : null;

  const orgId = session.organization.id;
  // Пользовательским клиентом: RLS — второй слой того же правила.
  const supabase = await createClient();
  const [{ data: employee, error: empErr }, { data: current, error: curErr }] = await Promise.all([
    supabase.from("employees").select("id").eq("id", employeeId).eq("organization_id", orgId).maybeSingle(),
    supabase
      .from("employee_hr_health")
      .select("severe_disability")
      .eq("employee_id", employeeId)
      .eq("organization_id", orgId)
      .maybeSingle(),
  ]);
  if (empErr) throw new ActionError(explainDbError(empErr));
  // Чужой или переехавший сотрудник: писать некуда.
  if (!employee) throw new ActionError("errNoRightsHere");
  if (curErr) throw new ActionError(explainDbError(curErr));
  // Не изменилось — ни записи, ни строки журнала.
  const before = (current as { severe_disability: boolean | null } | null)?.severe_disability ?? null;
  if (current && before === next) return;
  if (!current && next === null) return;

  const { data: saved, error } = await supabase
    .from("employee_hr_health")
    .upsert(
      { organization_id: orgId, employee_id: employeeId, severe_disability: next, updated_by: session.userId },
      { onConflict: "employee_id" },
    )
    .select("id");
  if (error) throw new ActionError(explainDbError(error));
  // Ноль строк без ошибки — политика отказала: «Сохранено» было бы враньём.
  if (!saved?.length) throw new ActionError("errNoRightsHere");
  // Журнал (audit_log) с 197 читают только админы фирмы (admin_org_ids());
  // остальным события отдаёт audit_entity_events по белому списку, и этого
  // действия в нём нет. Всё равно пишем только факт правки, без значения
  // (решение 27.09 — данные ст. 9 в журнал не пишем).
  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "employee",
    entityId: employeeId,
    action: "severe_disability_changed",
    payload: { employee_id: employeeId },
  });
  revalidatePath(`/employees/${employeeId}`);
}
