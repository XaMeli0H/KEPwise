import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaintDrivers } from "@/lib/complaints/query";
import { getOrgTours } from "@/lib/tours/query";
import { ComplaintForm } from "@/components/complaints/complaint-form";

export default async function NewComplaintPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const [drivers, tours] = await Promise.all([
    getComplaintDrivers(session.organization.id),
    getOrgTours(session.organization.id),
  ]);

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "complaintAdd")}</h1>
      <ComplaintForm drivers={drivers} tours={tours} />
    </div>
  );
}
