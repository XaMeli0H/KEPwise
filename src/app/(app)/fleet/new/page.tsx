import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { VehicleForm } from "@/components/fleet/vehicle-form";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type { Employee } from "@/types/database";

export default async function NewVehiclePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "fleet") && session.membership?.role !== "admin") {
    redirect("/fleet");
  }

  const supabase = await createClient();
  const { data: employees } = await supabase
    .from("employees")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("is_active", true)
    .order("full_name");

  const occupiedBy = await getDriverOccupancy(session.organization.id);
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "addVehicle")}</h1>
      <VehicleForm employees={(employees as Employee[]) ?? []} occupiedBy={occupiedBy} />
    </div>
  );
}
