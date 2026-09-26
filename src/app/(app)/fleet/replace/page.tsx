import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { AppIcon } from "@/components/ui/app-icon";
import { VehicleReplaceWizard } from "@/components/fleet/vehicle-replace-wizard";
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
  searchParams: Promise<{ employee?: string; vehicle?: string; reason?: string; archived?: string }>;
}) {
  const sp = await searchParams;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "fleet")) redirect(homePath(session));

  const orgId = session.organization.id;
  const supabase = await createClient();
  const locale = resolveLocale(session.profile?.locale);

  const [{ data: employees }, { data: vehicles }, occupiedBy] = await Promise.all([
    supabase
      .from("employees")
      .select("id, full_name")
      .eq("organization_id", orgId)
      // Любой сотрудник, не только водитель: машину и карту получает и управляющий (14.09).
      .is("archived_at", null)
      .order("full_name"),
    supabase
      .from("vehicles")
      .select("id, fleet_number, plate_number, make, model, assigned_employee_id")
      .eq("organization_id", orgId)
      .eq("is_archived", false)
      .order("fleet_number"),
    getDriverOccupancy(orgId),
  ]);

  const nameByEmployeeId = new Map((employees ?? []).map((e) => [e.id, e.full_name]));

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        <AppIcon name="key" className="inline size-5 -translate-y-px" /> {t(locale, "replaceVehicleTitle")}
      </h1>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <VehicleReplaceWizard
          orgId={orgId}
          performerName={session.profile?.full_name || ""}
          employees={(employees ?? []).map((e) => ({
            id: e.id,
            full_name: e.full_name,
            currentVehicleFleetNumber: occupiedBy[e.id] ?? null,
          }))}
          vehicles={(vehicles ?? []).map((v) => ({
            id: v.id,
            fleet_number: v.fleet_number,
            plate_number: v.plate_number,
            make: v.make,
            model: v.model,
            occupantName: v.assigned_employee_id
              ? (nameByEmployeeId.get(v.assigned_employee_id) ?? null)
              : null,
          }))}
          fixedEmployeeId={sp.employee || undefined}
          fixedVehicleId={sp.vehicle || undefined}
          fixedReason={REASONS.has(sp.reason as HandoverReason) ? (sp.reason as HandoverReason) : undefined}
          archivedVehicleId={sp.archived || undefined}
        />
      </div>
    </div>
  );
}
