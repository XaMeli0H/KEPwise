// Оборудование мастерской — один список на фирму (246): реестр, UVV-проверки с журналом.
import { redirect } from "next/navigation";
import { canWrite, getSessionContext, hasOrgContext } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { getEquipmentList } from "@/lib/workshop/query";
import { workshopCompanyId, workshopPageRights } from "@/lib/workshop/require-server";
import { todayIn } from "@/lib/i18n/datetime";
import { EquipmentSection } from "@/components/workshop/equipment-section";

export default async function WorkshopEquipmentPage() {
  const session = await getSessionContext();
  if (!hasOrgContext(session)) redirect("/login");
  // Право и список — одной волной; без права RLS отдаст пусто, решение ниже уведёт со страницы.
  const [rights, equipment] = await Promise.all([
    workshopPageRights(session),
    getEquipmentList(workshopCompanyId(session), session.organization.timezone),
  ]);
  if (!rights.view) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canEdit = rights.edit;
  // Право есть, а подписка в «только чтение»: кнопок нет — говорим почему (как в ремонтах).
  const readOnly = !canWrite(session);
  // «Сегодня» в поясе фирмы: до двух ночи по Берлину UTC — ещё вчера (L, 27.09). По нему же
  // форма проверки ставит дату по умолчанию и не пускает будущую — как и сервер.
  const today = todayIn(session.organization.timezone);

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t(locale, "workshopEquipment")}</h1>
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      <EquipmentSection equipment={equipment} canEdit={canEdit} locale={locale} today={today} />
    </div>
  );
}
