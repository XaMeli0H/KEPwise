// src/lib/scheduling/leave-create-server.ts — ядро создания отпуска.
//
// Отпуск заводят из двух мест: форма «Отпусков» (`addLeave`) и форма дня курьера
// в «Планировке туров» (`setCourierLeave`, спек 2026-10-11 § 4.3). Правило у них
// одно — второй отпуск на те же дни не пишется, строка получает автора из сессии,
// событие уходит в журнал, — поэтому оно живёт здесь, а не в двух копиях.
//
// Не "use server": экспорт из такого файла стал бы конечной точкой, доступной
// клиенту, — а гарда здесь нет намеренно. Право проверяет вызывающее действие
// (`requireSchedulingAccess` или `requirePlanEdit`) и передаёт уже проверенную
// сессию; сотрудника своей локации тоже подтверждает оно (`assertOwned`).
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "@/lib/actions/explain-error";
import { recordAuditEvent } from "@/lib/audit/log";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { createClient } from "@/lib/supabase/server";
import type { LeaveStatus, LeaveType } from "@/types/database";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Второй отпуск на те же дни списал бы их из остатка дважды (ночной аудит
 * 27.09, L8/S1-M4): почти всегда это повторное нажатие или забытая запись.
 * Отказ словами — поправить или удалить существующий.
 */
export async function assertNoLeaveOverlap(
  supabase: Db,
  orgId: string,
  employeeId: string,
  startsOn: string,
  endsOn: string,
): Promise<void> {
  const { data: overlap, error } = await supabase
    .from("leaves")
    .select("id")
    .eq("organization_id", orgId)
    .eq("employee_id", employeeId)
    .lte("starts_on", endsOn)
    .gte("ends_on", startsOn)
    .limit(1);
  if (error) throw new ActionError(explainDbError(error));
  if (overlap?.length) throw new ActionError("leaveOverlap");
}

/**
 * Записать отпуск: проверка пересечения, строка, событие журнала. Возвращает id.
 * `source` — откуда запись, если не из «Отпусков»: в журнале видно, что отпуск
 * поставили из плана курьеров.
 */
export async function createLeaveRow(
  supabase: Db,
  session: OrgSessionContext,
  input: {
    employee_id: string;
    leave_type: LeaveType;
    starts_on: string;
    ends_on: string;
    status: LeaveStatus;
    note: string;
    source?: "courier_plan";
  },
): Promise<string> {
  const orgId = session.organization.id;
  await assertNoLeaveOverlap(supabase, orgId, input.employee_id, input.starts_on, input.ends_on);

  const { data, error } = await supabase
    .from("leaves")
    .insert({
      organization_id: orgId,
      employee_id: input.employee_id,
      leave_type: input.leave_type,
      starts_on: input.starts_on,
      ends_on: input.ends_on,
      status: input.status,
      note: input.note,
      created_by: session.userId,
    })
    .select("id")
    .single();
  if (error) throw new ActionError(explainDbError(error));

  await recordAuditEvent({
    organizationId: orgId,
    actorId: session.userId,
    entityType: "leave",
    entityId: data.id,
    action: "created",
    payload: {
      employee_id: input.employee_id,
      leave_type: input.leave_type,
      starts_on: input.starts_on,
      ends_on: input.ends_on,
      ...(input.source ? { source: input.source } : {}),
    },
  });
  return data.id as string;
}
