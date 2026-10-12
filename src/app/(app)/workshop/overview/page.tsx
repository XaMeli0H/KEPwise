// «Обзор» мастерской одной колонкой — телефон и планшет (спек 2026-10-12). Открывается
// кнопкой дашборда в шапке; на компьютере тот же обзор стоит прямо на `/workshop`, а этот
// адрес работает и там (ссылку могли переслать с телефона). Только читает.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { WorkshopOverview, WorkshopOverviewDateLine } from "@/components/workshop/workshop-overview";

export default async function WorkshopOverviewPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const org = session as OrgSessionContext;
  // Видит обзор тот, кто видит «Мастерскую»: право `maintenance` в любой организации фирмы.
  const rights = await workshopPageRights(org);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="page-title">{t(locale, "workshopNav")}</h1>
        <WorkshopOverviewDateLine session={org} />
      </div>
      <WorkshopOverview session={org} canEdit={rights.edit} layout="column" />
    </div>
  );
}
