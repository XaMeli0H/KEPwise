import { cache } from "react";
import { cookies, headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { resolveRequestLocale } from "@/lib/i18n/messages";
import type { SessionContext } from "@/types/database";

// Wrapped in React cache(): deduped per request, so the (app) layout and the
// page it renders share ONE session lookup instead of querying Supabase twice.
export const getSessionContext = cache(
  async (): Promise<SessionContext | null> => {
    const supabase = await createClient();
    const {
      data: { user },
    } = await supabase.auth.getUser();

    if (!user) return null;

    // profile and membership both depend only on user.id — fetch in parallel.
    const [{ data: profile }, { data: membership }] = await Promise.all([
      supabase.from("profiles").select("*").eq("id", user.id).maybeSingle(),
      supabase
        .from("organization_members")
        .select("*")
        .eq("user_id", user.id)
        .eq("is_active", true)
        .limit(1)
        .maybeSingle(),
    ]);

    let organization = null;
    if (membership) {
      const { data } = await supabase
        .from("organizations")
        .select("*")
        .eq("id", membership.organization_id)
        .maybeSingle();
      organization = data;
    }

    // Effective UI locale: explicit cookie → chosen non-default profile → browser.
    // Overriding profile.locale here means every page (which reads it via
    // resolveLocale) gets the browser-default behaviour with no per-page change.
    const cookieStore = await cookies();
    const acceptLanguage = (await headers()).get("accept-language");
    const locale = resolveRequestLocale({
      cookieLocale: cookieStore.get("kepwise-locale")?.value,
      profileLocale: profile?.locale,
      acceptLanguage,
    });

    return {
      userId: user.id,
      email: user.email ?? "",
      profile: profile ? { ...profile, locale } : null,
      membership: membership ?? null,
      organization,
    };
  },
);

// Владелец компании — всегда полный доступ.
export function isOwner(session: SessionContext): boolean {
  return Boolean(session.membership?.is_owner);
}

// Область «Администрирование» (аккаунты/права/настройки): владелец ИЛИ выданное право admin=edit.
export function canAdmin(session: SessionContext): boolean {
  const m = session.membership;
  return Boolean(m && (m.is_owner || m.module_access?.admin === "edit"));
}
// Совместимость: многие страницы зовут isAdmin для гейта настроек — теперь = canAdmin.
export const isAdmin = canAdmin;

// Просмотр модуля: владелец / админ-область / уровень view|edit.
export function hasModuleAccess(session: SessionContext, module: string): boolean {
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  const level = m.module_access?.[module as keyof typeof m.module_access];
  return level === "view" || level === "edit";
}

// Редактирование модуля: владелец / админ-область / уровень edit.
export function canEditModule(session: SessionContext, module: string): boolean {
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return m.module_access?.[module as keyof typeof m.module_access] === "edit";
}
