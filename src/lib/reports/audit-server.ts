// Каждая выгрузка отчёта — строка audit_log (спек досье § 9). Пишется сервисным
// ключом после гарда: политика вставки не пустила бы провайдера в сессии поддержки и
// строку в организацию машины из другой локации. Не записалось — файл не отдаём.
import { buildAuditEvent, type AuditEventRow } from "@/lib/audit/event";
import { createAdminClient } from "@/lib/supabase/admin";
import type { SessionContext } from "@/types/database";

export type ReportExportInput = {
  organizationId: string;
  /**
   * Объект выгрузки. `staff_briefing` — ведомость инструктажа (Nachweis): её
   * выносят наружу с ФИО и картинками подписей всего штата, поэтому она
   * журналируется так же, как досье машины.
   * `employee` — досье сотрудника: личное дело человека целиком, и запись о том,
   * кто и когда его выгрузил, обязательна тем более (ст. 15 / ст. 20 DSGVO).
   */
  entityType:
    | "vehicle"
    | "employee"
    | "organization"
    | "staff_briefing"
    // «Инвентарь» (спек 9): протокол пересчёта, выгрузка реестра для Steuerberater, лист наклеек.
    | "inventory_count"
    | "inventory_register"
    | "inventory_labels";
  entityId: string | null;
  report: string;
  details: Record<string, unknown>;
};

export function buildReportAuditEvent(actorId: string, input: ReportExportInput): AuditEventRow {
  return buildAuditEvent({
    organizationId: input.organizationId,
    actorId,
    entityType: input.entityType,
    entityId: input.entityId,
    action: "report_exported",
    payload: { report: input.report, ...input.details },
  });
}

/**
 * Пишет событие выгрузки. Массив — «Все локации» (07.10): по строке в журнал каждого
 * депо, чьи данные ушли в файл, ОДНОЙ вставкой — записалось всё или ничего (строки
 * одной формы, так что пакетная вставка не подставит NULL вместо умолчаний).
 */
export async function recordReportExport(
  session: SessionContext,
  input: ReportExportInput | ReportExportInput[],
): Promise<boolean> {
  const many = Array.isArray(input);
  const count = many ? input.length : 1;
  if (count === 0) return false;
  try {
    const admin = createAdminClient();
    const rows = many ? input.map((i) => buildReportAuditEvent(session.userId, i)) : buildReportAuditEvent(session.userId, input);
    const { data, error } = await admin.from("audit_log").insert(rows).select("id");
    if (error || (data?.length ?? 0) < count) {
      console.error("[reports/audit]", error?.message ?? "no row");
      return false;
    }
    return true;
  } catch (e) {
    console.error("[reports/audit]", e instanceof Error ? e.message : e);
    return false;
  }
}
