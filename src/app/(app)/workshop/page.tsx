import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, type OrgSessionContext } from "@/lib/auth/session";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { Suspense } from "react";
import { DashButton } from "@/components/layout/dash-button";
import { HubLink } from "@/components/ui/hub-link";

// Хаб «Werkstatt» («Обзор»): три раздела. Регламент и сводка гарантий — не отдельные
// плитки: регламент — вкладка внутри «Ремонтов», гарантия видна в ремонтах и оборудовании.
export default async function WorkshopPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Как у «Карт»: без права на модуль хаб не показываем — иначе прямой адрес
  // открывал бы ссылки, которые молча отскакивают. Право — «в любой организации фирмы».
  const rights = await workshopPageRights(session as OrgSessionContext);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h1 className="page-title">{t(locale, "workshopNav")}</h1>
          <p className="text-sm text-muted-foreground">{t(locale, "workshopSubtitle")}</p>
        </div>
        {/* Значок дашборда справа от заголовка — на компьютере открывает «Обзор»; на телефоне
            ту же кнопку держит шапка, слева от колокольчика (решение владельца 12.10). */}
        <Suspense fallback={null}>
          <DashButton variant="title" rights={{ employees: false, fleet: false, workshop: true }} />
        </Suspense>
      </div>
      <HubLink
        href="/workshop/repairs"
        icon="wrench"
        title={t(locale, "workshopRepairs")}
        desc={t(locale, "repairHubDesc")}
      />
      <HubLink
        href="/workshop/stock"
        icon="archive"
        title={t(locale, "workshopStock")}
        desc={t(locale, "workshopStockDesc")}
      />
      <HubLink
        href="/workshop/purchases"
        icon="euro"
        title={t(locale, "wsPurchases")}
        desc={t(locale, "wsPurchasesDesc")}
      />
      <HubLink
        href="/workshop/equipment"
        icon="package"
        title={t(locale, "workshopEquipment")}
        desc={t(locale, "workshopEquipmentDesc")}
      />
    </div>
  );
}
