import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { VehicleForm } from "@/components/fleet/vehicle-form";
import { t, type Locale } from "@/lib/i18n/messages";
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

  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "addVehicle")}</h1>
      <VehicleForm employees={(employees as Employee[]) ?? []} />
    </div>
  );
}
