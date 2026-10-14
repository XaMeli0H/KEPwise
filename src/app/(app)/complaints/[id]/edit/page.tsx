import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { dateIn, todayIn } from "@/lib/i18n/datetime";
import { getComplaint, getComplaintExtraParcels } from "@/lib/complaints/query";
import { getComplaintPeople, getComplaintTours } from "@/lib/complaints/people-server";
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
  const orgId = session.organization.id;
  const timeZone = session.organization.timezone || "Europe/Berlin";
  const [data, extras, tours] = await Promise.all([
    getComplaint(orgId, id, { timeZone }),
    getComplaintExtraParcels(orgId, id),
    getComplaintTours(orgId),
  ]);
  if (!data) notFound();
  // Люди — на день доставки (иначе поступления): ручной выбор показывает тех, кто
  // работал в тот день, первыми. День известен только из самой жалобы.
  const c = data.complaint;
  const peopleOn = c.delivered_at ? dateIn(c.delivered_at, timeZone) : c.occurred_on || todayIn(timeZone);
  const people = await getComplaintPeople(orgId, peopleOn);

  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "edit")}</h1>
      <ComplaintForm
        tours={tours}
        people={people}
        peopleOn={peopleOn}
        timeZone={timeZone}
        canSetState={canEditModule(session, "depots") && Boolean(session.company)}
        complaint={c}
        extraParcels={extras}
        driverName={data.driverName}
      />
    </div>
  );
}
