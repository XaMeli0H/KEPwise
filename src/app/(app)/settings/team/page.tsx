import Link from "next/link";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, isAdmin, isOwner } from "@/lib/auth/session";
import { MemberAccessForm } from "@/components/team/member-access-form";
import { AddAccountForm } from "@/components/team/add-account-form";
import { TwoFactorEnroll, TwoFactorChallenge } from "@/components/auth/two-factor";
import { t, tFormat, resolveLocale } from "@/lib/i18n/messages";
import type { OrganizationMember, Profile } from "@/types/database";

export default async function TeamSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session)) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);

  const supabase = await createClient();

  // 2FA обязательна для доступа к «Команда и права» (защита от взлома аккаунтов
  // сотрудников — здесь заводят логины и раздают права). Без аутентификатора —
  // экран настройки; с ним, но без пройденного кода — ввод кода. Остальное
  // приложение остаётся доступным без 2FA.
  const [{ data: aal }, { data: factors }] = await Promise.all([
    supabase.auth.mfa.getAuthenticatorAssuranceLevel(),
    supabase.auth.mfa.listFactors(),
  ]);
  const verifiedTotp = (factors?.totp ?? []).find((f) => f.status === "verified");
  if (!verifiedTotp) {
    return (
      <div className="mx-auto max-w-md space-y-4">
        <h1 className="text-xl font-semibold">
          <AppIcon name="lock" className="inline size-5 -translate-y-px" /> {t(locale, "team")}
        </h1>
        <p className="text-sm text-muted-foreground">{t(locale, "twoFaTeamGate")}</p>
        <TwoFactorEnroll hintKey="twoFaEnrollHintUser" />
      </div>
    );
  }
  if (aal?.currentLevel !== "aal2") {
    return (
      <div className="mx-auto max-w-md space-y-4">
        <h1 className="text-xl font-semibold">
          <AppIcon name="lock" className="inline size-5 -translate-y-px" /> {t(locale, "team")}
        </h1>
        <p className="text-sm text-muted-foreground">{t(locale, "twoFaTeamGate")}</p>
        <TwoFactorChallenge factorId={verifiedTotp.id} />
      </div>
    );
  }

  const { data: members } = await supabase
    .from("organization_members")
    .select("*")
    .eq("organization_id", session.organization.id)
    .eq("is_active", true);

  const profiles = await Promise.all(
    ((members as OrganizationMember[]) ?? []).map(async (m) => {
      const { data } = await supabase
        .from("profiles")
        .select("*")
        .eq("id", m.user_id)
        .maybeSingle();
      return { member: m, profile: data as Profile | null };
    }),
  );

  // Привязки к сотрудникам: user_id → сотрудник (для метки «Сотрудник: {name}»).
  const { data: linkedEmployees } = await supabase
    .from("employees")
    .select("id, user_id, full_name")
    .eq("organization_id", session.organization.id)
    .not("user_id", "is", null);
  const employeeByUserId = new Map(
    (linkedEmployees ?? []).map((e) => [e.user_id as string, e]),
  );

  // Логины (email) — из auth.users через сервисный клиент.
  const emailById = new Map<string, string>();
  try {
    const admin = createAdminClient();
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 200 });
    for (const u of list?.users ?? []) emailById.set(u.id, u.email ?? "");
  } catch {
    // нет service-role ключа — просто не показываем email
  }

  const viewerIsOwner = isOwner(session);

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "team")}</h1>
      <div className="mb-4">
        <AddAccountForm viewerIsOwner={viewerIsOwner} />
      </div>
      <div className="space-y-4">
        {profiles.map(({ member, profile }) => {
          const linkedEmployee = employeeByUserId.get(member.user_id);
          return (
            <div key={member.id}>
              <p className="mb-2 flex flex-wrap items-center gap-2 text-sm font-medium">
                {profile?.full_name || emailById.get(member.user_id) || t(locale, "teamMemberNoName")}
                {linkedEmployee && (
                  <Link
                    href={`/employees/${linkedEmployee.id}`}
                    className="rounded-full bg-accent/15 px-2 py-0.5 text-xs font-medium text-accent hover:underline"
                  >
                    {tFormat(locale, "linkedEmployee", { name: linkedEmployee.full_name as string })}
                  </Link>
                )}
              </p>
              <MemberAccessForm
                member={member}
                viewerIsOwner={viewerIsOwner}
                email={emailById.get(member.user_id)}
              />
            </div>
          );
        })}
      </div>
    </div>
  );
}
