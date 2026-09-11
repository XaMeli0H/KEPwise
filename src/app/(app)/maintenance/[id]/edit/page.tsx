import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getRepair } from "@/lib/maintenance/query";
import { RepairForm } from "@/components/maintenance/repair-form";

export default async function EditRepairPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "maintenance")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const data = await getRepair(session.organization.id, id);
  if (!data) notFound();

  const partsCost = data.parts.reduce((s, p) => s + p.cost, 0);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "edit")}</h1>
      <RepairForm
        repair={data.repair}
        vehicleLabel={data.vehicle?.plate_number ?? data.vehicle?.fleet_number ?? ""}
        partsCost={partsCost}
      />
    </div>
  );
}
