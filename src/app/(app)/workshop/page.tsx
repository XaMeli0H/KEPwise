import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";

// Хаб «Werkstatt» («Обзор»): три раздела. Регламент и сводка гарантий — не отдельные
// плитки: регламент — вкладка внутри «Ремонтов», гарантия видна в ремонтах и оборудовании.
export default async function WorkshopPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Как у «Карт»: без права на модуль хаб не показываем — иначе прямой адрес
  // открывал бы ссылки, которые молча отскакивают.
  // TODO(workshop-page-guard): право по активной организации; нужно «maintenance в любой организации фирмы».
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/tools");
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="page-title">{t(locale, "workshopNav")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "workshopSubtitle")}</p>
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
        href="/workshop/equipment"
        icon="package"
        title={t(locale, "workshopEquipment")}
        desc={t(locale, "workshopEquipmentDesc")}
      />
    </div>
  );
}
