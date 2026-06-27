import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { getSessionContext, isAdmin, isOwner } from "@/lib/auth/session";
import { MemberAccessForm } from "@/components/team/member-access-form";
import { AddAccountForm } from "@/components/team/add-account-form";
import { t, resolveLocale } from "@/lib/i18n/messages";
import type { OrganizationMember, Profile } from "@/types/database";

export default async function TeamSettingsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!isAdmin(session)) redirect("/fleet");

  const supabase = await createClient();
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

  // Логины (email) — из auth.users через сервисный клиент.
  const emailById = new Map<string, string>();
  try {
    const admin = createAdminClient();
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 200 });
    for (const u of list?.users ?? []) emailById.set(u.id, u.email ?? "");
  } catch {
    // нет service-role ключа — просто не показываем email
  }

  const locale = resolveLocale(session.profile?.locale);
  const viewerIsOwner = isOwner(session);

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "team")}</h1>
      <div className="mb-4">
        <AddAccountForm viewerIsOwner={viewerIsOwner} />
      </div>
      <div className="space-y-4">
        {profiles.map(({ member, profile }) => (
          <div key={member.id}>
            <p className="text-sm font-medium">{profile?.full_name || member.user_id}</p>
            {emailById.get(member.user_id) && (
              <p className="mb-2 text-xs text-muted-foreground">{emailById.get(member.user_id)}</p>
            )}
            <MemberAccessForm member={member} viewerIsOwner={viewerIsOwner} />
          </div>
        ))}
      </div>
    </div>
  );
}
