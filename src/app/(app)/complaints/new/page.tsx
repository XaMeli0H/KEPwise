import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { getComplaintPeople, getComplaintTours } from "@/lib/complaints/people-server";
import { ComplaintForm } from "@/components/complaints/complaint-form";

export default async function NewComplaintPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const timeZone = session.organization.timezone || "Europe/Berlin";
  const today = todayIn(timeZone);
  // Туры и люди — функциями базы (claims не читает tours/employees). Одна волна.
  // Праздники и срок форма спрашивает у previewDueAt: тот же расчёт, что при записи.
  const [tours, people] = await Promise.all([getComplaintTours(orgId), getComplaintPeople(orgId, today)]);

  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "complaintAdd")}</h1>
      <ComplaintForm
        tours={tours}
        people={people}
        peopleOn={today}
        timeZone={timeZone}
        canSetState={canEditModule(session, "depots") && Boolean(session.company)}
      />
    </div>
  );
}
