// Новая бумага Auftraggeber вручную; `?expected=<id>` — «Внести вручную» у ожидаемого требования
// (спек, уточнение 5): форма предзаполнена посылками, крестиком, туром и водителем,
// сохранение дополняет то же требование (`addWarenschaden(input, expectedId)`).
import { notFound, redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { todayIn } from "@/lib/i18n/datetime";
import { getComplaintPeople, getComplaintTours } from "@/lib/warenschaden/people-server";
import { getWarenschaden } from "@/lib/warenschaden/query";
import { ClaimForm } from "@/components/warenschaden/claim-form";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export default async function NewWarenschadenPage({
  searchParams,
}: {
  searchParams: Promise<{ expected?: string }>;
}) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!canEditModule(session, "claims")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const timeZone = session.organization.timezone || "Europe/Berlin";
  const today = todayIn(timeZone);
  const { expected } = await searchParams;
  if (expected !== undefined && !UUID.test(expected)) notFound();

  // Одна волна: туры и люди — функциями базы (claims не читает tours/employees).
  const [tours, people, waiting] = await Promise.all([
    getComplaintTours(orgId),
    getComplaintPeople(orgId, today),
    expected ? getWarenschaden(orgId, expected, { timeZone }) : Promise.resolve(null),
  ]);
  if (expected && !waiting) notFound();
  // Бумага уже пришла (соседняя вкладка, крон) — дополнять нечего: карточка покажет, что есть.
  if (waiting && waiting.claim.status !== "expected" && waiting.claim.status !== "no_consequence") {
    redirect(`/warenschaden/${waiting.claim.id}`);
  }

  return (
    <div className="space-y-4">
      <h1 className="page-title">{t(locale, "uhbAdd")}</h1>
      <ClaimForm
        orgId={orgId}
        tours={tours}
        people={people}
        peopleOn={today}
        timeZone={timeZone}
        canSetState={canEditModule(session, "depots") && Boolean(session.company)}
        mode={waiting ? "expected" : "new"}
        claim={waiting?.claim}
        extraParcels={waiting?.extraParcels}
        driverName={waiting?.driverName}
      />
    </div>
  );
}
