// src/app/(app)/marktzugang/subcontractors/page.tsx — Marktzugang: Nachunternehmer
// компании (209: у головной организации). Для Eigenerklärung PQ-KEP — число
// водителей и PQ-KEP-номер субподрядчика (R-E13 — этап 4).
import { MaNoAccess, MaReadOnlyNotice } from "@/components/marktzugang/read-only-notice";
import { FocusScreen } from "@/components/ui/focus-screen";
import { t } from "@/lib/i18n/messages";
import { maPageContext } from "@/lib/marktzugang/page-context";
import { getMaSubcontractors } from "@/lib/marktzugang/query";
import { MaSubcontractorsList } from "@/components/marktzugang/subcontractors-list";

export default async function MaSubcontractorsPage() {
  const { session, locale, canEdit, companyId, state, editElsewhere } = await maPageContext();
  if (!state.rights.canRead) return <MaNoAccess locale={locale} />;
  const subcontractors = await getMaSubcontractors(companyId);

  return (
    <FocusScreen title={t(locale, "maSubcontractorsTitle")}>
      <MaReadOnlyNotice session={session} locale={locale} canEdit={canEdit} editElsewhere={editElsewhere} />
      <section className="rounded-2xl bg-card p-4 shadow-sm">
        <MaSubcontractorsList items={subcontractors} canEdit={canEdit} />
      </section>
    </FocusScreen>
  );
}
