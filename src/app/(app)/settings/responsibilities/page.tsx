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

  const [allMembers, rows] = await Promise.all([
    // С отключёнными: занятое ими место не должно выглядеть пустым (271, Р.2).
    getMembers(session.organization.id, { includeInactive: true }),
    getResponsibilities(session.organization.id),
  ]);
  // Отключённые нужны только те, кто стоит в слоте: в выборе их нет.
  const inSlot = new Set(rows.map((r) => r.member_id));
  const members = allMembers.filter((m) => m.isActive || inSlot.has(m.id));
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
  // Имя отключённого RLS профилей не отдаёт (197: «co-member» — только активные), и
  // занятое им место читалось бы «Без имени». Берём только имена тех отключённых,
  // кто стоит в слоте этой организации, — после гарда страницы.
  const offIds = members.filter((m) => !m.isActive && !m.fullName).map((m) => m.userId);
  const [emails, offNames] = await Promise.all([
    canTeam && nameless.length
      ? emailsByUserIds(createAdminClient(), nameless).catch(() => new Map<string, { email: string }>())
      : new Map<string, { email: string }>(),
    offIds.length
      ? createAdminClient()
          .from("profiles")
          .select("id, full_name")
          .in("id", offIds)
          .then(({ data }) => new Map((data ?? []).map((p) => [p.id as string, (p.full_name as string) || ""])))
      : new Map<string, string>(),
  ]);
  const named = members.map((m) =>
    m.fullName
      ? m
      : {
          ...m,
          fullName: offNames.get(m.userId) || emails.get(m.userId)?.email || t(locale, "teamMemberNoName"),
        },
  );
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
        <ResponsibilitiesForm members={named} current={responsibilityMap(rows)} canEdit={canEdit} />
      </section>
    </div>
  );
}
