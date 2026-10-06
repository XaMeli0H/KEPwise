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

export async function recordReportExport(session: SessionContext, input: ReportExportInput): Promise<boolean> {
  try {
    const admin = createAdminClient();
    const { data, error } = await admin.from("audit_log").insert(buildReportAuditEvent(session.userId, input)).select("id");
    if (error || !data?.length) {
      console.error("[reports/audit]", error?.message ?? "no row");
      return false;
    }
    return true;
  } catch (e) {
    console.error("[reports/audit]", e instanceof Error ? e.message : e);
    return false;
  }
}
