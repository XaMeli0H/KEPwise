import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { HubLink } from "@/components/ui/hub-link";
import { ComingSoonItem } from "@/components/ui/coming-soon-item";

// Хаб «Werkstatt» по схеме Миши (колонка 4): ремонты уже живут во вкладке
// машины; склад, шины, оборудование и проверки — заглушки будущих разделов.
export default async function WorkshopPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  const locale = resolveLocale(session.profile?.locale);
  const soon = { badge: t(locale, "comingSoon"), note: t(locale, "comingSoonNote") };

  return (
    <div className="space-y-3">
      <div>
        <h1 className="text-xl font-semibold">{t(locale, "workshopNav")}</h1>
        <p className="text-sm text-muted-foreground">{t(locale, "workshopSubtitle")}</p>
      </div>
      <HubLink
        href="/fleet"
        icon="wrench"
        title={t(locale, "workshopRepairs")}
        desc={t(locale, "workshopRepairsDesc")}
      />
      <ComingSoonItem
        icon="archive"
        title={t(locale, "workshopStock")}
        desc={t(locale, "workshopStockDesc")}
        {...soon}
      />
      <ComingSoonItem
        icon="package"
        title={t(locale, "workshopEquipment")}
        desc={t(locale, "workshopEquipmentDesc")}
        {...soon}
      />
      <ComingSoonItem
        icon="ok"
        title={t(locale, "workshopWarranty")}
        desc={t(locale, "workshopWarrantyDesc")}
        {...soon}
      />
      <ComingSoonItem
        icon="shield"
        title={t(locale, "workshopUvv")}
        desc={t(locale, "workshopUvvDesc")}
        {...soon}
      />
    </div>
  );
}
