// src/app/(app)/settings/onboarding/page.tsx — правила приёма на работу.
//
// Экран отвечает на одну жалобу: онбординг был одинаков для всех, и бухгалтеру
// висели сканер, машина и тур. Здесь компания решает, какие пункты кому
// положены и кто их отмечает.
import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { getSessionContext, isAdmin, canWrite } from "@/lib/auth/session";
import { getMembers } from "@/lib/members/query";
import { getOnboardingItems } from "@/lib/personnel/onboarding-query";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { OnboardingItemsForm } from "@/components/personnel/onboarding-items-form";

export default async function OnboardingSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  // Правила приёма — админское дело: это устройство процесса, а не работа с
  // конкретным человеком.
  if (!isAdmin(session)) redirect(homePath(session));
  // Только чтение (подписка): кнопки «Сохранить» вели к отказу гарда.
  const readOnly = !canWrite(session);

  const locale = resolveLocale(session.profile?.locale);
  const [items, members] = await Promise.all([
    getOnboardingItems(session.organization.id),
    getMembers(session.organization.id),
  ]);

  return (
    <div>
      <h1 className="mb-1 text-xl font-semibold">{t(locale, "onboardingSettings")}</h1>
      <p className="mb-4 text-sm text-muted-foreground">{t(locale, "onboardingSettingsDesc")}</p>
      {readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      <fieldset disabled={readOnly} className="contents">
        <OnboardingItemsForm items={items} members={members} />
      </fieldset>
    </div>
  );
}
