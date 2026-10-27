import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { getSessionContext, isAdmin, hasModuleAccess, SubscriptionReadOnlyError } from "@/lib/auth/session";
import { ReactivateMemberButton } from "@/components/team/reactivate-member-button";
import { AddAccountForm } from "@/components/team/add-account-form";
import { TeamTabs } from "@/components/team/team-tabs";
import { TeamPeopleList, type TeamPersonRow } from "@/components/team/team-people-list";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { summarizeAccess } from "@/lib/team/module-access";
import { loadTeam } from "@/lib/team/load-team";
import { linkedTeamCandidates } from "@/lib/actions/company-links";
import { loadAccessCandidates } from "@/lib/team/access-candidates-server";

// «Команда» → вкладка «Люди» (редизайн 29.09, вариант 1): список с цветными
// аватарами, ролью и направлениями. Права человека — во вкладке «Права»
// (/settings/team/rights?user=…), куда ведёт нажатие на строку.
export default async function TeamSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "team")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  const canResp = isAdmin(session) || hasModuleAccess(session, "responsibilities");

  // ВТОРОГО ФАКТОРА ЗДЕСЬ БОЛЬШЕ НЕТ (решение владельца 20.09): доступ решают только права.
  // Люди связанных фирм — той же волной: «Добавить из фирмы “Б”». Нет права или связки,
  // не прочиталось — блока просто нет, страница от этого не падает.
  // Кандидаты на доступ (17.10) — та же волна: доступ выдаётся только сотруднику
  // без аккаунта. Не прочиталось — null, форма скажет об этом, а не «все с доступом».
  const [team, linkedCandidates, accessCandidates] = await Promise.all([
    loadTeam(session),
    linkedTeamCandidates().catch((e) => {
      // Нет права / «только чтение» / демо — штатное «блока нет»; остальное — сбой чтения, в лог.
      const code = (e as { digest?: string })?.digest;
      if (code !== "Forbidden" && code !== "errDemoRestricted" && !(e instanceof SubscriptionReadOnlyError)) {
        console.error("[settings/team] linkedTeamCandidates:", e instanceof Error ? e.message : e);
      }
      return [];
    }),
    loadAccessCandidates(session).catch((e) => {
      console.error("[settings/team] accessCandidates:", e instanceof Error ? e.message : e);
      return null;
    }),
  ]);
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

  const rows: TeamPersonRow[] = team.members.map((m) => {
    const profile = team.profileById.get(m.user_id);
    const email = team.emailById.get(m.user_id) ?? null;
    const accepted = team.acceptedById.get(m.user_id) ?? true;
    const summary = summarizeAccess(m.module_access ?? {}, m.is_owner);
    const isAdminRow = !m.is_owner && m.module_access?.admin === "edit";
    const access = m.is_owner
      ? t(locale, "ownerFullAccess")
      : isAdminRow
        ? t(locale, "teamChipAdmin")
        : summary.key === "moduleAccessCount"
          ? tFormat(locale, "moduleAccessCount", { count: String(summary.count) })
          : t(locale, summary.key);
    const areas = (team.respByMember.get(m.id) ?? []).map((c) => t(locale, c));
    const parts = [access, ...(areas.length ? [tFormat(locale, "teamResponsibleFor", { list: areas.join(", ") })] : [])];
    if (session.depots.length > 1) {
      parts.push(
        m.depotIds.length === 1 ? t(locale, "depotInCountOne") : tFormat(locale, "depotInCount", { count: String(m.depotIds.length) }),
      );
    }
    const chips: TeamPersonRow["chips"] = [];
    if (isAdminRow) chips.push({ label: t(locale, "teamChipAdmin"), tone: "accent" });
    if (!accepted) chips.push({ label: t(locale, "teamChipNotSignedIn"), tone: "warn" });
    if (team.dismissedOpen.has(m.user_id) && !m.is_owner) chips.push({ label: t(locale, "teamDismissedAccessOpen"), tone: "danger" });
    return {
      userId: m.user_id,
      // Без имени в профиле заголовком становится email (владелец из /platform всегда без имени).
      name: profile?.full_name || email || t(locale, "teamMemberNoName"),
      email,
      isOwner: m.is_owner,
      photoHref: team.photoHrefByUserId.get(m.user_id) ?? null,
      subline: parts.join(" · "),
      chips,
      muted: !accepted,
    };
  });
  // Владелец первым, дальше по имени — как в макете.
  rows.sort((a, b) => Number(b.isOwner) - Number(a.isOwner) || a.name.localeCompare(b.name));

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t(locale, "team")}</h1>
      <TeamTabs locale={locale} active="people" peopleCount={rows.length} canTeam canOnline={isAdmin(session) && !session.observerMode} canResp={canResp} />
      {team.readOnly && (
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {!team.readOnly && !team.canEdit && <p className="text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>}
      <fieldset disabled={team.readOnly} className="contents">
        {team.canEdit && (
          <AddAccountForm
            viewerIsOwner={team.viewerIsOwner}
            depots={session.depots}
            currentDepotId={session.organization.id}
            hiddenModules={team.hiddenModules}
            grantCeiling={team.grantCeiling}
            linkedCandidates={linkedCandidates}
            employeeCandidates={accessCandidates?.candidates ?? null}
            employeesHidden={accessCandidates?.noReadRight ?? false}
          />
        )}
        <TeamPeopleList rows={rows} hint={t(locale, "teamOpenHint")} />
        {team.inactive.length > 0 && (
          <section className="pt-3">
            <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t(locale, "inactiveMembers")} · {team.inactive.length}
            </p>
            <ul className="space-y-2">
              {team.inactive.map((m) => (
                <li key={m.id} className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border bg-card p-3 text-sm">
                  <span className="min-w-0 truncate text-muted-foreground">{team.emailById.get(m.user_id) || m.user_id}</span>
                  {team.canEdit && !team.lockOf(m) && <ReactivateMemberButton memberId={m.id} />}
                </li>
              ))}
            </ul>
          </section>
        )}
      </fieldset>
    </div>
  );
}
