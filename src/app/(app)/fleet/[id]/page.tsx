import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { VehicleForm } from "@/components/fleet/vehicle-form";
import { HealthBadge } from "@/components/ui/health-badge";
import { Button } from "@/components/ui/button";
import { archiveVehicle, confirmReplacement } from "@/lib/actions/fleet";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
import { getFreeVehicles } from "@/lib/fleet/replacement";
import { BreakdownDialog } from "@/components/fleet/breakdown-dialog";
import { getVehicleTasks } from "@/lib/vehicle-tasks/query";
import { VehicleTasksSection } from "@/components/fleet/vehicle-tasks-section";
import { VehicleDocumentsSection } from "@/components/fleet/vehicle-documents-section";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import type { Employee, Vehicle, VehicleDocument, VehicleHealth } from "@/types/database";

export default async function VehicleDetailPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "fleet") && session.membership?.role !== "admin") {
    redirect("/fleet");
  }

  const supabase = await createClient();
  const orgId = session.organization.id;

  const [{ data: vehicle }, { data: health }, { data: employees }] = await Promise.all([
    supabase.from("vehicles").select("*").eq("id", id).eq("organization_id", orgId).single(),
    supabase.from("vehicle_health").select("*").eq("id", id).maybeSingle(),
    supabase.from("employees").select("*").eq("organization_id", orgId).eq("is_active", true),
  ]);

  let replacement = null;
  if (vehicle?.replacement_suggested_vehicle_id) {
    const { data } = await supabase
      .from("vehicles")
      .select("fleet_number, plate_number")
      .eq("id", vehicle.replacement_suggested_vehicle_id)
      .maybeSingle();
    replacement = data;
  }

  if (!vehicle) notFound();

  const [occupiedBy, tasks, freeVehicles, { data: vehicleDocs }] = await Promise.all([
    getDriverOccupancy(orgId, id),
    getVehicleTasks(orgId, id),
    getFreeVehicles(orgId, { excludeVehicleId: id }),
    supabase
      .from("vehicle_documents")
      .select("*")
      .eq("vehicle_id", id)
      .eq("organization_id", orgId)
      .order("created_at"),
  ]);
  const locale = resolveLocale(session.profile?.locale);
  const today = new Date().toISOString().slice(0, 10);
  const v = vehicle as Vehicle;
  const h = health as VehicleHealth | null;

  return (
    <div>
      <div className="mb-4 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">{v.fleet_number}</h1>
          <p className="text-sm text-muted-foreground">{v.plate_number}</p>
        </div>
        {h && <HealthBadge status={h.health_status} />}
      </div>

      {h && (
        <p className="mb-4 rounded-2xl bg-card p-4 text-sm text-muted-foreground">
          {tFormat(locale, "serviceIn", { km: h.km_until_service.toLocaleString(locale) })}{" "}
          ({h.next_service_odometer.toLocaleString(locale)} km)
        </p>
      )}

      <div className="mb-4 flex gap-2">
        <Link href={`/fleet/${id}/odometer`} className="flex-1">
          <Button variant="secondary" className="w-full">
            {t(locale, "recordOdometer")}
          </Button>
        </Link>
        {!v.is_archived && (
          <form
            action={async () => {
              "use server";
              await archiveVehicle(id);
            }}
            className="flex-1"
          >
            <Button type="submit" variant="danger" className="w-full">
              {t(locale, "archive")}
            </Button>
          </form>
        )}
      </div>

      {v.replacement_suggested_vehicle_id && replacement && (
        <div className="mb-4 rounded-2xl border border-blue-200 bg-blue-50 p-4 text-sm">
          <p className="font-medium">{t(locale, "replacementSuggested")}</p>
          <p className="mt-1">
            {replacement.fleet_number} — {replacement.plate_number}
          </p>
          <form
            action={async () => {
              "use server";
              await confirmReplacement(id, v.replacement_suggested_vehicle_id!);
            }}
            className="mt-3"
          >
            <Button type="submit">{t(locale, "confirmReplacement")}</Button>
          </form>
        </div>
      )}

      {!v.is_archived && (
        <div className="mb-4">
          <BreakdownDialog
            vehicleId={id}
            freeVehicles={freeVehicles}
            hasDriver={Boolean(v.assigned_employee_id)}
          />
        </div>
      )}

      <div className="mb-4">
        <VehicleTasksSection vehicleId={id} tasks={tasks} />
      </div>

      <div className="mb-4">
        <VehicleDocumentsSection
          vehicleId={id}
          documents={(vehicleDocs as VehicleDocument[]) ?? []}
          today={today}
          locale={locale}
        />
      </div>

      <VehicleForm vehicle={v} employees={(employees as Employee[]) ?? []} occupiedBy={occupiedBy} />
    </div>
  );
}
