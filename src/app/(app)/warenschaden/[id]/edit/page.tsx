// Правка требования: поля бумаги, посылки, тур и водитель, новые файлы. Ожидаемое — без
// блока бумаги; закрытое «Потеряно» — сумма и водитель под замком (форма объясняет).
import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { getComplaintPeople, getComplaintTours } from "@/lib/warenschaden/people-server";
import { getWarenschaden } from "@/lib/warenschaden/query";
import { ClaimForm } from "@/components/warenschaden/claim-form";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function EditWarenschadenPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!UUID.test(id)) notFound();
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const timeZone = session.organization.timezone || "Europe/Berlin";
  const [data, tours] = await Promise.all([getWarenschaden(orgId, id, { timeZone }), getComplaintTours(orgId)]);
  if (!data) notFound();
  // Люди — на день поступления бумаги: ручной выбор показывает работавших тогда первыми.
  const peopleOn = data.claim.received_on ?? todayIn(timeZone);
  const people = await getComplaintPeople(orgId, peopleOn);

  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "edit")}</h1>
      <ClaimForm
        orgId={orgId}
        tours={tours}
        people={people}
        peopleOn={peopleOn}
        timeZone={timeZone}
        canSetState={canEditModule(session, "depots") && Boolean(session.company)}
        mode="edit"
        claim={data.claim}
        extraParcels={data.extraParcels}
        driverName={data.driverName}
      />
    </div>
  );
}
