import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getMaintenanceVehicles } from "@/lib/maintenance/query";
import { RepairForm } from "@/components/maintenance/repair-form";

export default async function NewRepairPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const vehicles = await getMaintenanceVehicles(session.organization.id);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "repairAdd")}</h1>
      <RepairForm vehicles={vehicles} />
    </div>
  );
}
