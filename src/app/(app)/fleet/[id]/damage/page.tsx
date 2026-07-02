import { redirect, notFound } from "next/navigation";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { t, resolveLocale } from "@/lib/i18n/messages";
import { VanDamageInspector } from "@/components/fleet/van-damage-inspector";

export default async function VehicleDamagePage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "inspection") && !canEditModule(session, "fleet")) {
    redirect("/fleet");
  }

  const supabase = await createClient();
  const { data: vehicle } = await supabase
    .from("vehicles")
    .select("id, fleet_number, plate_number, make, model")
    .eq("id", id)
    .eq("organization_id", session.organization.id)
    .maybeSingle();
  if (!vehicle) notFound();

  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">
        🔧 {t(locale, "damageInspection")} — {vehicle.fleet_number} · {vehicle.plate_number}
      </h1>
      <div className="rounded-2xl bg-card p-4 shadow-sm">
        <VanDamageInspector vehicleId={id} />
      </div>
    </div>
  );
}
