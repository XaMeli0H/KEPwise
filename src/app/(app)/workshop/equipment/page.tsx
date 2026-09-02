// Оборудование мастерской: реестр, гарантия, UVV-проверки с журналом.
import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getEquipmentList } from "@/lib/workshop/query";
import { EquipmentSection } from "@/components/workshop/equipment-section";

export default async function WorkshopEquipmentPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/workshop");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "maintenance");
  const today = new Date().toISOString().slice(0, 10);
  const equipment = await getEquipmentList(session.organization.id);

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <h1 className="text-xl font-semibold">{t(locale, "workshopEquipment")}</h1>
        <Link href="/workshop" className="shrink-0 text-sm text-accent underline">
          {t(locale, "back")}
        </Link>
      </div>
      <EquipmentSection equipment={equipment} canEdit={canEdit} locale={locale} today={today} />
    </div>
  );
}
