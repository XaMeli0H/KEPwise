import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";

// Хаб «Werkstatt» по схеме Миши (колонка 4): ремонты живут во вкладке машины;
// склад, оборудование (вместе с UVV-проверками) и гарантия — свои страницы.
export default async function WorkshopPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Как у «Карт»: без права на модуль хаб не показываем — иначе прямой адрес
  // открывал бы пять ссылок, из которых четыре молча отскакивают.
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/tools");
  const locale = resolveLocale(session.profile?.locale);

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "workshopNav")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "workshopSubtitle")}</p>
      </div>
      {/* /maintenance, а не /fleet (M5, 27.09): мастер без «Автопарка» список
          автопарка не открывает, и ссылка молча уводила его на главную. */}
      <HubLink
        href="/maintenance"
        icon="wrench"
        title={t(locale, "workshopRepairs")}
        desc={t(locale, "workshopRepairsDesc")}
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
      <HubLink
        href="/workshop/service-plan"
        icon="belt"
        title={t(locale, "servicePlan")}
        desc={t(locale, "servicePlanDesc")}
      />
      <HubLink
        href="/workshop/warranty"
        icon="ok"
        title={t(locale, "workshopWarranty")}
        desc={t(locale, "workshopWarrantyDesc")}
      />
      <HubLink
        href="/workshop/equipment"
        icon="shield"
        title={t(locale, "workshopUvv")}
        desc={t(locale, "workshopUvvDesc")}
      />
    </div>
  );
}
