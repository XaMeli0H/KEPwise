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
 * админ видит все). 2FA здесь больше не проверяется: она обязательна для всех
 * (жёсткий гейт в layout), мягкое напоминание потеряло смысл.
 */
export async function routedReminders(
  session: SessionLike,
): Promise<{ reminders: Reminder[] }> {
  if (!session.organization) return { reminders: [] };
  const orgId = session.organization.id;
  const supabase = await createClient();
  const [allReminders, responsibilities, { data: ownerRow }] = await Promise.all([
    getReminders(orgId),
    getResponsibilities(orgId),
    supabase
      .from("organization_members")
      .select("id")
      .eq("organization_id", orgId)
      .eq("is_owner", true)
      .maybeSingle(),
  ]);

  const reminders = session.isPlatformAdmin
    ? allReminders
    : visibleReminders(allReminders, {
        responsibilities,
        viewerMemberId: session.membership?.id ?? null,
        ownerMemberId: ownerRow?.id ?? null,
      });
  return { reminders };
}
