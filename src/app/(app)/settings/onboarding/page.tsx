// src/app/(app)/settings/onboarding/page.tsx — правила приёма на работу.
//
// Два чек-листа компании — оперативный и операционный. Решение 12.09: просто
// конфигуратор пунктов, без должностей, ответственных и сроков.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, isAdmin, canWrite, canEditModule, hasModuleAccess } from "@/lib/auth/session";
import { getOnboardingGroupRoles, getOnboardingItems } from "@/lib/personnel/onboarding-query";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { OnboardingItemsForm } from "@/components/personnel/onboarding-items-form";
import { planStandardUpgrade } from "@/lib/personnel/onboarding-standard";
import { standardLabelsAllLocales } from "@/lib/personnel/onboarding-standard-labels";
import { createClient } from "@/lib/supabase/server";

export default async function OnboardingSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Правила приёма — админское дело: это устройство процесса, а не работа с
  // конкретным человеком.
  if (!isAdmin(session) && !hasModuleAccess(session, "onboarding")) redirect(homePath(session));
  // Только чтение (подписка): кнопки «Сохранить» вели к отказу гарда.
  const readOnly = !canWrite(session);
  // Право «просмотр» показывает пункты, но кнопки закрыты (B3).
  const canEdit = !readOnly && canEditModule(session, "onboarding");

  const locale = resolveLocale(session.profile?.locale);
  // Одной волной: пункты и то, кому положена каждая колонка (171).
  const [items, groupRoles] = await Promise.all([
    getOnboardingItems(session.organization.id),
    getOnboardingGroupRoles(session.organization.id),
  ]);

  // Переход на стандарт (204): план и, для своих пунктов, у скольких людей они
  // отмечены — предпросмотр объединения называет число, а не «отметки перейдут».
  const plan = planStandardUpgrade(items, standardLabelsAllLocales());
  const own = items.filter((i) => !i.isDefault);
  const supabase = await createClient();
  const ownUsage = plan.add.length && own.length
    ? await Promise.all(
        own.map(async (i) => {
          const { count } = await supabase
            .from("employees")
            .select("id", { count: "exact", head: true })
            .eq("organization_id", session.organization!.id)
            .not(`onboarding->>${i.key}`, "is", null);
          return [i.key, count ?? 0] as const;
        }),
      )
    : [];

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "onboardingSettings")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "onboardingSettingsDesc")}</p>
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {!readOnly && !canEdit && (
        <p className="mb-3 text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>
      )}
      <fieldset disabled={!canEdit} className="contents">
        <OnboardingItemsForm
          items={items}
          groupRoles={groupRoles}
          plan={plan}
          ownUsage={Object.fromEntries(ownUsage)}
        />
      </fieldset>
    </div>
  );
}
