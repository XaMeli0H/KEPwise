import { redirect } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { getSessionContext, isAdmin } from "@/lib/auth/session";
import { MemberAccessForm } from "@/components/team/member-access-form";
import { t, type Locale } from "@/lib/i18n/messages";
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

  const locale = (session.profile?.locale === "ru" ? "ru" : "de") as Locale;

  return (
    <div>
      <h1 className="mb-4 text-xl font-semibold">{t(locale, "team")}</h1>
      <div className="space-y-4">
        {profiles.map(({ member, profile }) => (
          <div key={member.id}>
            <p className="mb-2 text-sm font-medium">
              {profile?.full_name || member.user_id}
            </p>
            <MemberAccessForm member={member} />
          </div>
        ))}
      </div>
    </div>
  );
}
