// Персональные напоминания зрителя: общий сборщик для страницы /reminders и
// бейджа на колокольчике в шапке — чтобы цифра всегда совпадала со страницей.
import { createClient } from "@/lib/supabase/server";
import { getReminders, visibleReminders, type Reminder, type RoutingMember } from "./query";
import { getResponsibilities } from "@/lib/responsibilities/query";
import { applyDismissals } from "./dismiss";
import { todayIn } from "@/lib/i18n/datetime";

type SessionLike = {
  organization: { id: string; timezone?: string | null } | null;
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
  // Участники нужны маршрутизации целиком: у ответственного без права на модуль
  // напоминание надо вернуть владельцу (visibleReminders). Одним запросом вместо
  // двух — владелец находится в этом же списке.
  const today = todayIn(session.organization.timezone);
  const [allReminders, responsibilities, { data: memberRows }, { data: factors }, { data: hidden }] =
    await Promise.all([
      getReminders(orgId),
      getResponsibilities(orgId),
      supabase
        .from("organization_members")
        .select("id, is_owner, is_active, module_access")
        .eq("organization_id", orgId),
      supabase.auth.mfa.listFactors(),
      // Свои отметки «скрыто»: RLS отдаёт только их, живые отбираем по дате.
      supabase
        .from("reminder_dismissals")
        .select("reminder_key, expires_on")
        .gte("expires_on", today),
    ]);
  const members: RoutingMember[] = (memberRows ?? []).map((m) => ({
    id: m.id as string,
    is_owner: Boolean(m.is_owner),
    is_active: Boolean(m.is_active),
    module_access: (m.module_access as Record<string, string> | null) ?? null,
  }));
  const ownerRow = members.find((m) => m.is_owner) ?? null;

  const routed = session.isPlatformAdmin
    ? allReminders
    : visibleReminders(allReminders, {
        responsibilities,
        viewerMemberId: session.membership?.id ?? null,
        ownerMemberId: ownerRow?.id ?? null,
        members,
      });
  const reminders = applyDismissals(routed, hidden ?? [], today);
  const has2fa = (factors?.totp ?? []).some((f) => f.status === "verified");
  // Депо без ответственных: всё уходит владельцу, и админ депо видит пустую
  // страницу без объяснения — страница показывает подсказку.
  return { reminders, has2fa, responsiblesCount: responsibilities.length };
}
