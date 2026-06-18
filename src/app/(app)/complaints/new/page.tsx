import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaintDrivers } from "@/lib/complaints/query";
import { ComplaintForm } from "@/components/complaints/complaint-form";

export default async function NewComplaintPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "claims")) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);
  const drivers = await getComplaintDrivers(session.organization.id);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "complaintAdd")}</h1>
      <ComplaintForm drivers={drivers} />
    </div>
  );
}
