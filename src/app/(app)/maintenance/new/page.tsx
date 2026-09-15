import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { getMaintenanceVehicles } from "@/lib/maintenance/query";
import { RepairForm } from "@/components/maintenance/repair-form";
import { getServicePlanItems } from "@/lib/workshop/plan-query";

export default async function NewRepairPage({
  searchParams,
}: {
  searchParams: Promise<{ vehicle?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "maintenance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const [vehicles, planItems] = await Promise.all([
    getMaintenanceVehicles(session.organization.id),
    getServicePlanItems(session.company?.id ?? session.organization.id),
  ]);
  const defaultVehicleId = (await searchParams).vehicle;

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "repairAdd")}</h1>
      <RepairForm
        vehicles={vehicles}
        defaultVehicleId={defaultVehicleId}
        servicePlanItems={planItems}
        today={todayIn(session.organization.timezone)}
      />
    </div>
  );
}
