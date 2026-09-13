// Персональные напоминания зрителя: общий сборщик для страницы /reminders и
// бейджа на колокольчике в шапке — чтобы цифра всегда совпадала со страницей.
import { createClient } from "@/lib/supabase/server";
import { getReminders, visibleReminders, type Reminder } from "./query";
import { getResponsibilities } from "@/lib/responsibilities/query";

type SessionLike = {
  organization: { id: string } | null;
  membership?: { id: string } | null;
  isPlatformAdmin: boolean;
};

/**
 * Напоминания, адресованные зрителю (роутинг по ответственным; платформенный
 * админ видит все), + есть ли у него 2FA (нет — страница/бейдж добавляют
 * pseudo-напоминание «настройте 2FA»).
 */
export async function routedReminders(
  session: SessionLike,
): Promise<{ reminders: Reminder[]; has2fa: boolean; responsiblesCount: number }> {
  if (!session.organization) return { reminders: [], has2fa: true, responsiblesCount: 0 };
  const orgId = session.organization.id;
  const supabase = await createClient();
  const [allReminders, responsibilities, { data: ownerRow }, { data: factors }] =
    await Promise.all([
      getReminders(orgId),
      getResponsibilities(orgId),
      supabase
        .from("organization_members")
        .select("id")
        .eq("organization_id", orgId)
        .eq("is_owner", true)
        .maybeSingle(),
      supabase.auth.mfa.listFactors(),
    ]);

  const reminders = session.isPlatformAdmin
    ? allReminders
    : visibleReminders(allReminders, {
        responsibilities,
        viewerMemberId: session.membership?.id ?? null,
        ownerMemberId: ownerRow?.id ?? null,
      });
  const has2fa = (factors?.totp ?? []).some((f) => f.status === "verified");
  // Депо без ответственных: всё уходит владельцу, и админ депо видит пустую
  // страницу без объяснения — страница показывает подсказку.
  return { reminders, has2fa, responsiblesCount: responsibilities.length };
}
