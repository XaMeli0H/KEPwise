import Link from "next/link";
import { homePath } from "@/lib/auth/home";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailsByUserIds, type AccountEmail } from "@/lib/auth/user-emails";
import { canWrite, canEditModule, getSessionContext, isAdmin, isOwner, hasModuleAccess } from "@/lib/auth/session";
import { explainDbError } from "@/lib/actions/explain-error";
import { checkTarget } from "@/lib/team/grant-limits";
import { ReactivateMemberButton } from "@/components/team/reactivate-member-button";
import { MemberAccessForm } from "@/components/team/member-access-form";
import { AddAccountForm } from "@/components/team/add-account-form";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import { summarizeAccess } from "@/lib/team/module-access";
import { dismissedWithOpenAccess } from "@/lib/team/dismissed-access";
import { kepgeoFlagFor } from "@/lib/telematics/positions-query";
import type { OrganizationMember, Profile } from "@/types/database";

export default async function TeamSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session) && !hasModuleAccess(session, "team")) redirect(homePath(session));
  const locale = resolveLocale(session.profile?.locale);
  // Право «KEPgeo» предлагаем только фирме, которую включила платформа (180):
  // иначе админ раздаёт право, которое ничего не открывает.
  const hiddenModules = (await kepgeoFlagFor(session.company?.id ?? session.organization.id)) ? [] : ["kepgeo"];

  const supabase = await createClient();

  // ВТОРОГО ФАКТОРА ЗДЕСЬ БОЛЬШЕ НЕТ (решение владельца 20.09). Раньше раздел
  // не открывался до ввода кода; теперь второй фактор — рекомендация, и её
  // человек видит напоминанием. Доступ решают только права.

  // Команда — на уровне компании (127): человек → его депо. Строка членства
  // для действий берётся из активного депо, если он там есть, иначе первая.
  const depotIds = session.depots.map((d) => d.id);
  const { data: companyRows, error: companyErr } = await supabase.rpc("company_members", { p_company: session.company!.id });
  // Отказ функции (нет прав на компанию) — не «в компании никого», но и не 500:
  // человек должен прочитать, в чём дело (B1, прогон 14.09).
  if (companyErr) {
    console.error("[settings/team] company_members:", companyErr.message);
    const reason = explainDbError(companyErr, "errTeamLoadFailed");
    return (
      <div>
        <h1 className="mb-4 text-xl font-semibold">{t(locale, "team")}</h1>
        <p className="rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, reason === "errNoRightsHere" ? "errNoRightsHere" : "errTeamLoadFailed")}
        </p>
      </div>
    );
  }
  const readOnly = !canWrite(session);
  // Право «просмотр» открывает список, но не правку (B3). Админ — всегда правка.
  const canEdit = !readOnly && canEditModule(session, "team");
  const full = isAdmin(session);
  const myDepots = session.depots.map((d) => d.id);
  // Строка, которую не-админ не трогает (149): себя, владельца, админа.
  const lockOf = (m: { user_id: string; is_owner: boolean; module_access: OrganizationMember["module_access"]; depotIds: string[] }) =>
    checkTarget(
      { userId: session.userId, depotIds: myDepots, full },
      { userId: m.user_id, isOwner: m.is_owner, access: m.module_access ?? {}, depotIds: m.depotIds },
    );
  type CompanyMemberRow = {
    user_id: string; is_owner: boolean; is_active: boolean; module_access: OrganizationMember["module_access"];
    ai_model: string | null; depot_ids: string[]; member_ids: string[]; created_at: string;
  };
  const toMember = (r: CompanyMemberRow): OrganizationMember & { depotIds: string[] } => {
      const at = r.depot_ids.indexOf(session.organization!.id);
      return {
        id: at >= 0 ? r.member_ids[at] : r.member_ids[0],
        organization_id: at >= 0 ? session.organization!.id : r.depot_ids[0],
        user_id: r.user_id,
        is_owner: r.is_owner,
        module_access: r.module_access ?? {},
        ai_model: r.ai_model,
        is_active: r.is_active,
        created_at: r.created_at,
        depotIds: r.depot_ids,
      };
  };
  const allRows = (companyRows ?? []) as CompanyMemberRow[];
  const members = allRows.filter((r) => r.is_active).map(toMember);
  // Отключённые — отдельным списком с кнопкой «Включить снова» (128).
  const inactive = allRows.filter((r) => !r.is_active).map(toMember);

  // Профили, привязки к сотрудникам и почты — одной волной (L, 27.09): раньше
  // профиль читался отдельным запросом на КАЖДОГО человека, ступенями.
  const userIds = allRows.map((r) => r.user_id);
  const [{ data: profileRows }, { data: linkedEmployees }, accounts] = await Promise.all([
    supabase.from("profiles").select("*").in("id", userIds),
    // Привязки к сотрудникам: user_id → сотрудник (для метки «Сотрудник: {name}»),
    // по всем депо компании.
    supabase
      .from("employees")
      .select("id, user_id, full_name, archived_at, termination_type")
      .in("organization_id", depotIds)
      .not("user_id", "is", null),
    // Логины (email) и статус приглашения — из auth.users через сервисный клиент,
    // ровно по людям команды (M8): первая страница listUsers теряла людей.
    // confirmed_at === null означает «приглашение ещё не принято»: именно по этому
    // признаку GoTrue решает, сработает ли повторный invite.
    (async () => {
      try {
        return await emailsByUserIds(createAdminClient(), userIds);
      } catch {
        // нет service-role ключа — просто не показываем email и статус
        return new Map<string, AccountEmail>();
      }
    })(),
  ]);
  const profileById = new Map(((profileRows ?? []) as Profile[]).map((p) => [p.id, p]));
  const profiles = members.map((m) => ({ member: m, profile: profileById.get(m.user_id) ?? null }));
  const employeeByUserId = new Map(
    (linkedEmployees ?? []).map((e) => [e.user_id as string, e]),
  );
  // Уволен, а вход открыт (197): уволен до 28.09 или закрыть не удалось. Метка
  // только если ни одной действующей записи в компании у аккаунта нет — человек,
  // переехавший в другую локацию, работает и вход ему нужен.
  const dismissedOpen = dismissedWithOpenAccess(
    (linkedEmployees ?? []) as { user_id: string; archived_at: string | null; termination_type: string | null }[],
  );
  const emailById = new Map([...accounts].map(([id, a]) => [id, a.email]));
  const acceptedById = new Map([...accounts].map(([id, a]) => [id, a.confirmed]));

  const viewerIsOwner = isOwner(session);
  // Потолок кнопки «Выдать все права»: у не-админа — его собственные права.
  const grantCeiling = full ? null : (session.membership?.module_access ?? {});

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "team")}</h1>
      {readOnly && (
        <p className="mb-4 rounded-xl border border-red-500/45 bg-red-500/12 p-3 text-sm text-red-700 dark:text-red-300">
          {t(locale, "billingReadOnlyBanner")}
        </p>
      )}
      {!readOnly && !canEdit && (
        <p className="mb-4 text-sm text-muted-foreground">{t(locale, "errNoRightsHere")}</p>
      )}
      <fieldset disabled={readOnly} className="contents">
      {canEdit && (
        <div className="mb-4">
          <AddAccountForm viewerIsOwner={viewerIsOwner} depots={session.depots} currentDepotId={session.organization.id} hiddenModules={hiddenModules} grantCeiling={grantCeiling} />
        </div>
      )}

      {/* Правила приёма — в общем списке настроек (/settings → «Приём на
          работу»), а не здесь: второй вход к тому же экрану из раздела прав
          читался как отдельная функция, которой нет (решение владельца 20.09). */}
      <div className="space-y-2">
        {profiles.map(({ member, profile }) => {
          const linkedEmployee = employeeByUserId.get(member.user_id);
          const email = emailById.get(member.user_id);
          const accepted = acceptedById.get(member.user_id) ?? true;
          const summary = summarizeAccess(member.module_access ?? {}, member.is_owner);
          // Без имени в профиле заголовком становится сам email — второй раз его
          // не печатаем (владелец из /platform всегда без имени: форма его не спрашивает).
          const title = profile?.full_name || email || t(locale, "teamMemberNoName");
          const showEmail = Boolean(email) && email !== title;
          return (
            <details
              key={member.id}
              className="group rounded-2xl border border-border bg-card"
            >
              <summary className="flex cursor-pointer list-none flex-wrap items-center gap-2 p-4 text-sm [&::-webkit-details-marker]:hidden">
                <span className="font-medium">{title}</span>
                {member.is_owner && <span className="text-accent">★</span>}
                {/* Разделитель приклеен к email: на узком экране «·» не уезжает
                    в начало следующей строки и не читается как маркер списка. */}
                {showEmail && <span className="text-xs text-muted-foreground">{email} ·</span>}
                <span className="text-xs text-muted-foreground">
                  {summary.key === "moduleAccessCount"
                    ? tFormat(locale, "moduleAccessCount", { count: String(summary.count) })
                    : t(locale, summary.key)}
                </span>
                {!accepted && (
                  <span className="rounded-full bg-muted px-2 py-0.5 text-xs text-muted-foreground">
                    {t(locale, "inviteNotAccepted")}
                  </span>
                )}
                {dismissedOpen.has(member.user_id) && !member.is_owner && (
                  <span className="rounded-full bg-danger/15 px-2 py-0.5 text-xs text-danger">
                    {t(locale, "teamDismissedAccessOpen")}
                  </span>
                )}
                {session.depots.length > 1 && (
                  <span className="text-xs text-muted-foreground">
                    {/* Единица — отдельной строкой: «an 1 Standorten» / «в 1
                        локациях» читается как недоделанный шаблон. Форм две:
                        для реальных чисел локаций (<20) этого хватает всем
                        шести языкам. */}
                    ·{" "}
                    {member.depotIds.length === 1
                      ? t(locale, "depotInCountOne")
                      : tFormat(locale, "depotInCount", { count: String(member.depotIds.length) })}
                  </span>
                )}
                {linkedEmployee && (
                  <Link prefetch={false}
                    href={`/employees/${linkedEmployee.id}`}
                    className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent hover:underline"
                  >
                    {tFormat(locale, "linkedEmployee", { name: linkedEmployee.full_name as string })}
                  </Link>
                )}
                <AppIcon
                  name="chevron"
                  className="ml-auto size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180"
                />
              </summary>
              <div className="border-t border-border p-4 pt-3">
                <MemberAccessForm
                  canEdit={canEdit && !lockOf(member)}
                  viewerIsAdmin={full}
                  lockedReason={canEdit ? (lockOf(member) ?? undefined) : undefined}
                  member={member}
                  viewerIsOwner={viewerIsOwner}
                  email={email}
                  inviteAccepted={accepted}
                  depots={session.depots}
                  depotIds={member.depotIds}
                  hiddenModules={hiddenModules}
                  grantCeiling={grantCeiling}
                />
              </div>
            </details>
          );
        })}
      </div>
      {inactive.length > 0 && (
        <section className="mt-6">
          <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            {t(locale, "inactiveMembers")} · {inactive.length}
          </p>
          <ul className="space-y-2">
            {inactive.map((m) => (
              <li key={m.id} className="flex items-center justify-between gap-3 rounded-2xl border border-dashed border-border bg-card p-3 text-sm">
                <span className="min-w-0 truncate text-muted-foreground">{emailById.get(m.user_id) || m.user_id}</span>
                {canEdit && !lockOf(m) && <ReactivateMemberButton memberId={m.id} />}
              </li>
            ))}
          </ul>
        </section>
      )}
      </fieldset>
    </div>
  );
}
