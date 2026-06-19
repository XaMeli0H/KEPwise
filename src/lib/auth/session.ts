import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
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

    return {
      userId: user.id,
      email: user.email ?? "",
      profile: profile ?? null,
      membership: membership ?? null,
      organization,
    };
  },
);

export function hasModuleAccess(
  session: SessionContext,
  module: string,
): boolean {
  if (!session.membership) return false;
  if (session.membership.role === "admin") return true;
  return Boolean(session.membership.module_access?.[module as keyof typeof session.membership.module_access]);
}

export function isAdmin(session: SessionContext): boolean {
  return session.membership?.role === "admin";
}
