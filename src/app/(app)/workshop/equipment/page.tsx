// Оборудование мастерской — один список на фирму (246): реестр, UVV-проверки с журналом.
import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess, hasOrgContext, isAdmin, canEditModule } from "@/lib/auth/session";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getEquipmentList } from "@/lib/workshop/query";
import { workshopCompanyId } from "@/lib/workshop/require-server";
import { todayIn } from "@/lib/i18n/datetime";
import { EquipmentSection } from "@/components/workshop/equipment-section";

export default async function WorkshopEquipmentPage() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "maintenance")) redirect("/workshop");
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = canEditModule(session, "maintenance");
  // «Сегодня» в поясе фирмы: до двух ночи по Берлину UTC — ещё вчера (L, 27.09).
  const today = todayIn(session.organization.timezone);
  const equipment = await getEquipmentList(workshopCompanyId(session), session.organization.timezone);

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t(locale, "workshopEquipment")}</h1>
      <EquipmentSection equipment={equipment} canEdit={canEdit} locale={locale} today={today} />
    </div>
  );
}
