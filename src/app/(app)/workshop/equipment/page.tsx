// Оборудование мастерской — один список на фирму (246): реестр, UVV-проверки с журналом.
import { redirect } from "next/navigation";
import { getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getEquipmentList } from "@/lib/workshop/query";
import { workshopPageRights } from "@/lib/workshop/require-server";
import { todayIn } from "@/lib/i18n/datetime";
import { EquipmentSection } from "@/components/workshop/equipment-section";

export default async function WorkshopEquipmentPage() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  const rights = await workshopPageRights(session);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = rights.edit;
  // «Сегодня» в поясе фирмы: до двух ночи по Берлину UTC — ещё вчера (L, 27.09).
  const today = todayIn(session.organization.timezone);
  const equipment = await getEquipmentList(rights.companyId, session.organization.timezone);

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t(locale, "workshopEquipment")}</h1>
      <EquipmentSection equipment={equipment} canEdit={canEdit} locale={locale} today={today} />
    </div>
  );
}
