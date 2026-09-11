import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getComplaint, getComplaintDrivers } from "@/lib/complaints/query";
import { getOrgTours } from "@/lib/tours/query";
import { ComplaintForm } from "@/components/complaints/complaint-form";

export default async function EditComplaintPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { id } = await params;
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const [data, drivers, tours] = await Promise.all([
    getComplaint(session.organization.id, id),
    getComplaintDrivers(session.organization.id),
    getOrgTours(session.organization.id),
  ]);
  if (!data) notFound();

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">{t(locale, "edit")}</h1>
      <ComplaintForm drivers={drivers} tours={tours} complaint={data.complaint} />
    </div>
  );
}
