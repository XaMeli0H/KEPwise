import { redirect } from "next/navigation";
import { homePath } from "@/lib/auth/home";
import { canEditModule, canWrite, getSessionContext, isAdmin, hasModuleAccess } from "@/lib/auth/session";
import { getMembers } from "@/lib/members/query";
import { getResponsibilities } from "@/lib/responsibilities/query";
import { responsibilityMap } from "@/lib/responsibilities/resolve";
import { ResponsibilitiesForm } from "@/components/team/responsibilities-form";
import { TeamTabs } from "@/components/team/team-tabs";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailsByUserIds } from "@/lib/auth/user-emails";

export default async function ResponsibilitiesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "responsibilities")) redirect(homePath(session));

  const [members, rows] = await Promise.all([
    getMembers(session.organization.id),
    getResponsibilities(session.organization.id),
  ]);
  const locale = resolveLocale(session.profile?.locale);
  const readOnly = !canWrite(session);
  // Просмотр — видно, кто за что отвечает, но не переназначить (B3).
  const canEdit = !readOnly && canEditModule(session, "responsibilities");

  // Вкладка «Ответственные» раздела «Команда» (редизайн 29.09, вариант 1).
  const canTeam = isAdmin(session) || hasModuleAccess(session, "team");
  // Без имени в профиле (владелец из /platform, приглашённый до первого входа) чип
  // показывал сырой UUID (QA 30.09). Почту — только тем, кому её и так видно во
  // вкладке «Люди»; остальным — «Без имени».
  const nameless = members.filter((m) => !m.fullName).map((m) => m.userId);
  const emails =
    canTeam && nameless.length
      ? await emailsByUserIds(createAdminClient(), nameless).catch(() => new Map<string, { email: string }>())
      : new Map<string, { email: string }>();
  const named = members.map((m) =>
    m.fullName ? m : { ...m, fullName: emails.get(m.userId)?.email || t(locale, "teamMemberNoName") },
  );
  // Пока экран редактирует одного ответственного — первый слот (второй — Task 3).
  const slot1: Record<string, string> = {};
  for (const [category, slots] of Object.entries(responsibilityMap(rows))) if (slots.slot1) slot1[category] = slots.slot1;
  return (
    <div className="space-y-3">
      <h1 className="page-title">{t(locale, canTeam ? "team" : "responsibilities")}</h1>
      <TeamTabs locale={locale} active="resp" canTeam={canTeam} canOnline={canTeam && isAdmin(session) && !session.observerMode} canResp />
      <p className="text-sm text-muted-foreground">{t(locale, "responsibilitiesHint")}</p>
      {readOnly ? (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      ) : (
        !canEdit && <p className="text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>
      )}
      <section className="rounded-2xl border border-border bg-card px-4 py-1 shadow-sm">
        <ResponsibilitiesForm members={named} current={slot1} canEdit={canEdit} />
      </section>
    </div>
  );
}
