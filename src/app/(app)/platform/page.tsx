import { redirect } from "next/navigation";
import { getSessionContext } from "@/lib/auth/session";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { formatDateTime } from "@/lib/i18n/datetime";
import { OrgRow } from "@/components/platform/org-row";
import { CreateOrgForm } from "@/components/platform/create-org-form";
import type { Organization } from "@/types/database";

export default async function PlatformPage() {
  const session = await getSessionContext();
  if (!session) redirect("/login");
  if (!session.isPlatformAdmin) redirect("/fleet");
  const locale = resolveLocale(session.profile?.locale);

  const supabase = await createClient();
  const [{ data: orgs }, { data: vrows }, { data: mrows }, { data: log }] = await Promise.all([
    supabase.from("organizations").select("*").order("created_at"),
    supabase.from("vehicles").select("organization_id").eq("is_archived", false),
    supabase.from("organization_members").select("organization_id").eq("is_active", true),
    supabase.from("platform_access_log").select("*").order("created_at", { ascending: false }).limit(15),
  ]);

  const count = (rows: { organization_id: string }[] | null) => {
    const m = new Map<string, number>();
    for (const r of rows ?? []) m.set(r.organization_id, (m.get(r.organization_id) ?? 0) + 1);
    return m;
  };
  const vCount = count(vrows);
  const mCount = count(mrows);
  const orgName = new Map((orgs as Organization[] | null)?.map((o) => [o.id, o.name]) ?? []);

  // Email владельца каждой компании (для хоста): owner member → auth-почта через admin.
  const { data: owners } = await supabase
    .from("organization_members")
    .select("organization_id, user_id")
    .eq("is_owner", true);
  const ownerEmailByOrg = new Map<string, string>();
  try {
    const admin = createAdminClient();
    const { data: list } = await admin.auth.admin.listUsers({ perPage: 1000 });
    const emailById = new Map((list?.users ?? []).map((u) => [u.id, u.email ?? ""]));
    for (const o of owners ?? []) {
      ownerEmailByOrg.set(o.organization_id as string, emailById.get(o.user_id as string) ?? "");
    }
  } catch {
    /* без сервисного ключа email владельца не покажем */
  }

  return (
    <div className="space-y-4">
      <h1 className="text-xl font-semibold">🛰️ {t(locale, "platform")}</h1>

      <CreateOrgForm />

      <div>
        <p className="mb-2 text-sm font-medium">{t(locale, "allOrganizations")}</p>
        <div className="space-y-2">
          {((orgs as Organization[] | null) ?? []).map((o) => (
            <OrgRow
              key={o.id}
              org={o}
              vehicles={vCount.get(o.id) ?? 0}
              members={mCount.get(o.id) ?? 0}
              ownerEmail={ownerEmailByOrg.get(o.id) ?? ""}
              isActive={o.id === session.organization?.id}
            />
          ))}
        </div>
      </div>

      {log && log.length > 0 && (
        <details className="rounded-2xl bg-card p-4 shadow-sm">
          <summary className="cursor-pointer text-sm font-medium">{t(locale, "platformAccessLog")}</summary>
          <ul className="mt-2 space-y-1 text-xs text-muted-foreground">
            {log.map((e) => (
              <li key={e.id} className="flex justify-between gap-2">
                <span>
                  {e.action}
                  {e.organization_id ? ` · ${orgName.get(e.organization_id) ?? "—"}` : ""}
                </span>
                <span className="shrink-0 tabular-nums">{formatDateTime(e.created_at, session.organization?.timezone, locale)}</span>
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}
