// Оборудование мастерской: реестр, гарантия, UVV-проверки с журналом.
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getEquipmentList } from "@/lib/workshop/query";
import { todayIn } from "@/lib/i18n/datetime";
import { EquipmentSection } from "@/components/workshop/equipment-section";

export default async function WorkshopEquipmentPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/workshop");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "maintenance");
  // «Сегодня» в поясе фирмы: до двух ночи по Берлину UTC — ещё вчера (L, 27.09).
  const today = todayIn(session.organization.timezone);
  const equipment = await getEquipmentList(session.organization.id, session.organization.timezone);

  return (
    <div className="space-y-3">
      <h1 className="text-xl font-semibold">{t(locale, "workshopEquipment")}</h1>
      <EquipmentSection equipment={equipment} canEdit={canEdit} locale={locale} today={today} />
    </div>
  );
}
