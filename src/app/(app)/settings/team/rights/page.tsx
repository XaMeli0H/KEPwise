import Link from "next/link";
import { memberEmailState } from "@/lib/team/member-email";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess, canOpenEmployeeCard } from "@/lib/auth/session";
import { MemberAccessForm } from "@/components/team/member-access-form";
import { TeamTabs } from "@/components/team/team-tabs";
import { PersonSwitcher } from "@/components/team/person-switcher";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { loadTeam } from "@/lib/team/load-team";

// «Команда» → вкладка «Права» (редизайн 29.09, вариант 1): один человек за раз —
// сверху «Чьи права», ниже его разделы переключателями «Нет / Смотреть /
// Менять», локации, администрирование, почта, приглашение, 2FA, отключение.
// Сама форма — прежняя MemberAccessForm: правила и сохранение не менялись.
export default async function TeamRightsPage({ searchParams }: { searchParams: Promise<{ user?: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "team")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canResp = isAdmin(session) || hasModuleAccess(session, "responsibilities");
  const canCard = canOpenEmployeeCard(session);

  const team = await loadTeam(session);
  if ("error" in team) {
    return (
      <div>
        <h1 className="mb-4 page-title">{t(locale, "team")}</h1>
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, team.error)}
        </p>
      </div>
    );
  }

  const nameOf = (userId: string) =>
    team.profileById.get(userId)?.full_name || team.emailById.get(userId) || t(locale, "teamMemberNoName");
  const people = team.members
    .map((m) => ({ userId: m.user_id, name: nameOf(m.user_id), isOwner: m.is_owner }))
    .sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.name.localeCompare(b.name));
  // Без ?user= — первый, кого этот человек вправе менять: так вкладка сразу
  // полезна, а не открывается на владельце, которого не изменить.
  const wanted = (await searchParams).user;
  const member =
    team.members.find((m) => m.user_id === wanted) ??
    team.members.find((m) => !team.lockOf(m) && m.user_id !== session.userId) ??
    team.members[0];

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t(locale, "team")}</h1>
      <TeamTabs locale={locale} active="rights" peopleCount={team.members.length} canTeam canOnline={isAdmin(session) && !session.observerMode} canResp={canResp} />
      {team.readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {!team.readOnly && !team.canEdit && <p className="text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>}
      {member && (
        <>
          <PersonSwitcher label={t(locale, "teamWhoseRights")} people={people} current={member.user_id} />
          {team.employeeByUserId.get(member.user_id) && (
            // Право «Команда» карточку не открывает (17.11.2026): без права на неё —
            // та же плашка, но текстом, а не ссылкой на домашний экран.
            canCard ? (
              <Link
                prefetch={false}
                href={`/employees/${team.employeeByUserId.get(member.user_id)!.id}`}
                className="inline-flex rounded-full bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent hover:underline"
              >
                {tFormat(locale, "linkedEmployee", { name: team.employeeByUserId.get(member.user_id)!.full_name })}
              </Link>
            ) : (
              <span className="inline-flex rounded-full bg-accent/15 px-2.5 py-1 text-xs font-medium text-accent">
                {tFormat(locale, "linkedEmployee", { name: team.employeeByUserId.get(member.user_id)!.full_name })}
              </span>
            )
          )}
          <fieldset disabled={team.readOnly} className="contents">
            <section className="rounded-2xl border border-border bg-card p-4 shadow-sm">
              {/* key — чтобы при смене человека форма начиналась с его прав, а
                  не держала состояние предыдущего. */}
              <MemberAccessForm
                key={member.user_id}
                canEdit={team.canEdit && !team.lockOf(member)}
                viewerIsAdmin={team.full}
                lockedReason={team.canEdit ? (team.lockOf(member) ?? undefined) : undefined}
                member={member}
                viewerIsOwner={team.viewerIsOwner}
                email={team.emailById.get(member.user_id)}
                inviteAccepted={team.acceptedById.get(member.user_id) ?? true}
                // Нет ответа Auth — поле закрыто и экран не утверждает, что человек «уже входил».
                emailState={memberEmailState(team.signedInById.get(member.user_id), session.isPlatformAdmin)}
                depots={session.depots}
                depotIds={member.depotIds}
                hiddenModules={team.hiddenModules}
                grantCeiling={team.grantCeiling}
              />
            </section>
          </fieldset>
        </>
      )}
    </div>
  );
}
