import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { VehicleForm } from "@/components/fleet/vehicle-form";
import { getDriverOccupancy } from "@/lib/fleet/occupancy";
import { t, resolveLocale } from "@/lib/i18n/messages";


export default async function NewVehiclePage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "fleet")) {
    redirect(homePath(session));
  }

  const supabase = await createClient();
  // Только id и имя — строки уходят в клиентский VehicleForm, а с select("*")
  // в payload попадали бы кадровые номера и реквизиты сотрудников.
  const { data: employees } = await supabase
    .from("employees")
    .select("id, full_name")
    .eq("organization_id", session.organization.id)
    .eq("is_active", true)
    .order("full_name");

  const occupiedBy = await getDriverOccupancy(session.organization.id);
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div>
      <h1 className="split-lead mb-4 text-xl font-semibold">{t(locale, "addVehicle")}</h1>
      <VehicleForm employees={(employees as { id: string; full_name: string }[]) ?? []} occupiedBy={occupiedBy} />
    </div>
  );
}
