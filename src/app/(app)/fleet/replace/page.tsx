import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { loadDriversAway } from "@/lib/fleet/driver-away-server";
import { driverAwayText } from "@/lib/fleet/driver-away-text";
import { AppIcon } from "@/components/ui/app-icon";
import { safeNextPath } from "@/lib/auth/safe-next";
import { VehicleReplaceWizard } from "@/components/fleet/vehicle-replace-wizard";
import { getLastCheckDates } from "@/lib/fleet/last-handover";
import type { HandoverReason } from "@/types/vehicle-handover";

const REASONS = new Set<HandoverReason>([
  "breakdown",
  "accident",
  "scheduled",
  "reassignment",
  "archive_replacement",
  "other",
]);

export default async function ReplaceVehiclePage({
  searchParams,
}: {
  searchParams: Promise<{ employee?: string; vehicle?: string; reason?: string; archived?: string; back?: string }>;
}) {
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "fleet")) redirect(homePath(session));

  const orgId = session.organization.id;
  const supabase = await createClient();
  const locale = resolveLocale(session.profile?.locale);

  const today = todayIn(session.organization.timezone);
  const [{ data: employees }, { data: vehicles }, occupiedBy, away] = await Promise.all([
    supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      // Любой сотрудник, не только водитель: машину и карту получает и управляющий (14.09).
      .is("archived_at", null)
      .order("full_name"),
    supabase
      .from("vehicles")
      .select("id, plate_number, make, model, assigned_employee_id")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("plate_number"),
    getDriverOccupancy(orgId),
    // Чья машина стоит из-за отпуска (05.10) — её и отдают подменному на это время.
    loadDriversAway(session, today),
  ]);
  // Причина — только у отпуска; больничный не называем (ст. 9 DSGVO), см. driver-away.ts.
  const awayLabel = (employeeId: string | null) => (employeeId ? driverAwayText(away.get(employeeId), today, locale) : null);

  const nameByEmployeeId = new Map((employees ?? []).map((e) => [e.id, e.full_name]));
  // Дата последней проверки (акт или осмотр, что позже) — в скобках у машины и у водителя (24.10).
  const lastCheck = await getLastCheckDates(
    orgId,
    (vehicles ?? []).map((v) => v.id),
  );
  const vehicleIdByEmployee = new Map(
    (vehicles ?? []).filter((v) => v.assigned_employee_id).map((v) => [v.assigned_employee_id as string, v.id]),
  );

  return (
    <div className="space-y-4">
      <h1 className="split-lead page-title">
        <AppIcon name="swap" className="inline size-5 -translate-y-px" /> {t(locale, "replaceVehicleTitle")}
      </h1>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <VehicleReplaceWizard
          orgId={orgId}
          performerName={session.profile?.full_name || ""}
          timezone={session.organization.timezone}
          employees={(employees ?? []).map((e) => ({
            id: e.id,
            full_name: e.full_name,
            currentVehiclePlate: occupiedBy[e.id] ?? null,
            lastCheck: lastCheck.get(vehicleIdByEmployee.get(e.id) ?? "") ?? null,
          }))}
          vehicles={(vehicles ?? []).map((v) => ({
            id: v.id,
            plate_number: v.plate_number,
            make: v.make,
            model: v.model,
            occupantName: v.assigned_employee_id
              ? (nameByEmployeeId.get(v.assigned_employee_id) ?? null)
              : null,
            occupantId: v.assigned_employee_id ?? null,
            occupantAway: awayLabel(v.assigned_employee_id),
            lastCheck: lastCheck.get(v.id) ?? null,
          }))}
          fixedEmployeeId={sp.employee || undefined}
          fixedVehicleId={sp.vehicle || undefined}
          fixedReason={REASONS.has(sp.reason as HandoverReason) ? (sp.reason as HandoverReason) : undefined}
          archivedVehicleId={sp.archived || undefined}
          returnTo={sp.back ? safeNextPath(sp.back) : undefined}
        />
      </div>
    </div>
  );
}
