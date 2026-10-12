// «Обзор» мастерской (спек 2026-10-12). Открывается кнопкой дашборда — на телефоне в шапке
// слева от колокольчика, на компьютере значком справа от заголовка «Мастерская» (решение
// владельца 12.10: и на компьютере обзор — по кнопке, страница `/workshop` остаётся списком разделов).
// На телефоне — одной колонкой; на компьютере от xl — в две колонки с лимитом строк. Только читает.
import { headers } from "next/headers";
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { isMobileDevice } from "@/lib/layout/desktop";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { Suspense } from "react";
import { DashButton } from "@/components/layout/dash-button";
import { WorkshopOverview, WorkshopOverviewDateLine } from "@/components/workshop/workshop-overview";

export default async function WorkshopOverviewPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const org = session as OrgSessionContext;
  // Видит обзор тот, кто видит «Мастерскую»: право `maintenance` в любой организации фирмы.
  const [rights, h] = await Promise.all([workshopPageRights(org), headers()]);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const desktop = !isMobileDevice({ chUaMobile: h.get("sec-ch-ua-mobile"), userAgent: h.get("user-agent") });

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t(locale, "workshopNav")}</h1>
          <WorkshopOverviewDateLine session={org} />
        </div>
        {/* Тот же значок, что на «Мастерской», здесь нажат: закрывает обзор (к списку разделов). */}
        <Suspense fallback={null}>
          <DashButton variant="title" rights={{ employees: false, fleet: false, workshop: true }} />
        </Suspense>
      </div>
      <WorkshopOverview session={org} canEdit={rights.edit} layout={desktop ? "desktop" : "column"} />
    </div>
  );
}
