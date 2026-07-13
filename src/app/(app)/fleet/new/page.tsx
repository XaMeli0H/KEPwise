import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { VehicleForm } from "@/components/fleet/vehicle-form";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type { Employee, Tour } from "@/types/database";

export default async function NewVehiclePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "fleet")) {
    redirect("/fleet");
  }

  const supabase = await createClient();
  const { data: employees } = await supabase
    .from("employees")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("is_active", true)
    .order("full_name");

  const { data: tours } = await supabase
    .from("tours")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("is_active", true)
    .order("tour_number");

  const occupiedBy = await getDriverOccupancy(session.organization.id);
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "addVehicle")}</h1>
      <VehicleForm
        employees={(employees as Employee[]) ?? []}
        tours={(tours as Tour[]) ?? []}
        occupiedBy={occupiedBy}
      />
    </div>
  );
}
