// Персональные напоминания зрителя: общий сборщик для страницы /reminders и
// бейджа на колокольчике в шапке — чтобы цифра всегда совпадала со страницей.
import { createClient } from "@/lib/supabase/server";
import {
  getReminders,
  isHealthReminder,
  mayReceiveInventoryReminder,
  mayReceiveVacationReminder,
  mayReceiveWorktimeReminder,
  visibleReminders,
  type Reminder,
  type RoutingMember,
} from "./query";
import { mayReceiveFuelAuditReminder } from "./fuel-month-block";
import { getResponsibilities } from "@/lib/responsibilities/query";
import { assembleReminders } from "./assemble";
import { pendingCompanyLinkReminders } from "./company-link-query";
import {
  dismissalVehicleReminders,
  mayReceiveDismissalVehicleReminder,
  type DueDismissalVehicleRow,
} from "./dismissal-vehicle-block";
import { todayIn } from "@/lib/i18n/datetime";

export type ReminderViewer = {
  organization: { id: string; timezone?: string | null; parent_id?: string | null } | null;
  membership?: { id: string; is_owner?: boolean; module_access?: Partial<Record<string, string>> | null } | null;
  isPlatformAdmin: boolean;
  userId?: string;
  /** Подписка организации; нет контекста — запись открыта (как `canWrite` сессии). */
  billing?: { accessLevel?: string } | null;
};

/**
 * Право на больничные у зрителя (hr|scheduling) — как hasModuleAccess, но без
 * платформенного байпаса: больничные провайдеру закрыты всегда (038).
 */
export function viewerCanSeeHealth(session: ReminderViewer): boolean {
  if (session.isPlatformAdmin) return false;
  const m = session.membership;
  if (!m) return false;
  if (m.is_owner || m.module_access?.admin === "edit") return true;
  return ["hr", "scheduling"].some((k) => {
    const level = m.module_access?.[k];
    return level === "view" || level === "edit";
  });
}

/** Зеркало `canWrite(session)` из session.ts — без импорта сессии (ReminderViewer структурный). */
export function viewerCanWrite(session: ReminderViewer): boolean {
  if (session.isPlatformAdmin) return true;
  if (!session.billing) return true;
  return session.billing.accessLevel === "full";
}

/**
 * Четыре флага зрителя для `getReminders` (4-й–7-й аргументы). Одна функция на оба
 * места вызова — колокольчик (`routedReminders`) и «Внимание» на главной
 * (`attention-server.ts`): `cache()` склеивает вызовы только при равных
 * аргументах, а разойдясь, движок считался бы дважды за рендер.
 *  — перенос отпуска: водителю строка не дойдёт ни при каком маршруте, гроссбух
 *    отпуска для него не считаем (декабрь–март);
 *  — подписка только для чтения: строки «Инвентаря» объясняют «после оплаты»;
 *  — «Инвентарь»: без права на раздел его чтения не делаются вовсе;
 *  — «Рабочее время»: без права `worktime` (и у платформы) чтение не делается;
 *  — «Топливо: месяцы аудита»: без «Топливо: запись» (и у платформы) чтение не делается.
 */
export function engineFlagArgs(session: ReminderViewer): [boolean, boolean, boolean, boolean, boolean] {
  return [
    mayReceiveVacationReminder(session),
    viewerCanWrite(session),
    mayReceiveInventoryReminder(session),
    mayReceiveWorktimeReminder(session),
    mayReceiveFuelAuditReminder(session),
  ];
}

/**
 * Напоминания, адресованные зрителю (роутинг по ответственным; платформенный
 * админ видит все), + есть ли у него 2FA (нет — страница/бейдж добавляют
 * pseudo-напоминание «настройте 2FA»).
 */
export async function routedReminders(
  session: ReminderViewer,
): Promise<{ reminders: Reminder[]; has2fa: boolean; responsiblesCount: number }> {
  if (!session.organization) return { reminders: [], has2fa: true, responsiblesCount: 0 };
  const orgId = session.organization.id;
  const supabase = await createClient();
  // Участники нужны маршрутизации целиком: у ответственного без права на модуль
  // напоминание надо вернуть владельцу (visibleReminders). Одним запросом вместо
  // двух — владелец находится в этом же списке.
  const today = todayIn(session.organization.timezone);
  // Уволенные с открытым входом (197) — только админу фирмы: закрыть вход может
  // лишь он, в «Команде и правах». По СВОЕМУ членству: провайдеру в чужой фирме
  // (членства там нет) не шлём — это дело фирмы; в своей фирме он такой же админ.
  const viewerIsAdmin = Boolean(
    session.membership?.is_owner || session.membership?.module_access?.admin === "edit",
  );
  // Связка фирм (236): подтверждает собственник головной фирмы — ему и строка.
  // Своё членство, не провайдерский вход: в чужой фирме подтверждать нечего.
  const ownsHead = Boolean(session.membership?.is_owner) && !session.organization.parent_id;
  const [
    allReminders,
    responsibilities,
    { data: memberRows },
    { data: factors },
    { data: hidden },
    { data: openAccess },
    linkReminders,
    { data: waitingVehicle },
  ] =
    await Promise.all([
      // Пояс и компания — из сессии: колокольчик спрашивает раз в минуту, и
      // перечитывать строку организации на каждый опрос незачем.
      getReminders(
        orgId,
        session.organization.timezone ?? null,
        session.organization.parent_id === undefined ? undefined : (session.organization.parent_id ?? orgId),
        // Флаги зрителя — из одного места: те же аргументы нужны «Вниманию» на
        // главной, иначе React cache() не склеит два прогона движка в один.
        ...engineFlagArgs(session),
      ),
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
      viewerIsAdmin
        ? supabase.rpc("dismissed_with_open_access", { p_org: orgId })
        : Promise.resolve({ data: null }),
      pendingCompanyLinkReminders({ companyId: orgId, isOwner: ownsHead, canWrite: viewerCanWrite(session) }),
      // Увольнение ждёт возврата машины (17.10): дата прошла, а за человеком машина,
      // и ночная задача его не архивирует. Админу (видит всех, решит, кому оформить
      // акт) и тому, кто сам вправе провести «Возврат машины» — «Автопарк: изменять».
      // Своим клиентом: обоим RLS отдаёт и машины, и людей (employees select пускает
      // модуль fleet). Строк немного (машины с закреплённым уволенным), потолка нет.
      mayReceiveDismissalVehicleReminder(session)
        ? supabase
            .from("vehicles")
            .select("plate_number, fleet_number, employees!inner(id, full_name)")
            .eq("organization_id", orgId)
            .eq("is_archived", false)
            .is("employees.archived_at", null)
            .not("employees.termination_type", "is", null)
            .lt("employees.employed_until", today)
            .order("fleet_number")
        : Promise.resolve({ data: null }),
    ]);
  const members: RoutingMember[] = (memberRows ?? []).map((m) => ({
    id: m.id as string,
    is_owner: Boolean(m.is_owner),
    is_active: Boolean(m.is_active),
    module_access: (m.module_access as Record<string, string> | null) ?? null,
  }));
  const ownerRow = members.find((m) => m.is_owner) ?? null;

  const routed = session.isPlatformAdmin
    ? allReminders.filter((r) => !isHealthReminder(r.category))
    : visibleReminders(allReminders, {
        responsibilities,
        viewerMemberId: session.membership?.id ?? null,
        ownerMemberId: ownerRow?.id ?? null,
        members,
        viewerUserId: session.userId ?? null,
        viewerCanSeeHealth: viewerCanSeeHealth(session),
      });
  const reminders = assembleReminders({
    // Обе строки требуют действия (админа; машину — и автопарка) и крестиком не прячутся.
    dismissedAccess: [
      ...dismissedAccessReminders((openAccess as DismissedWithAccess[] | null) ?? []),
      ...dismissalVehicleReminders((waitingVehicle as unknown as DueDismissalVehicleRow[] | null) ?? []),
    ],
    links: linkReminders,
    routed,
    hidden: hidden ?? [],
    today,
  });
  const has2fa = (factors?.totp ?? []).some((f) => f.status === "verified");
  // Депо без ответственных: всё уходит владельцу, и админ депо видит пустую
  // страницу без объяснения — страница показывает подсказку.
  return { reminders, has2fa, responsiblesCount: responsibilities.length };
}

type DismissedWithAccess = { employee_id: string; full_name: string; user_id: string };

/**
 * Уволен, а вход в фирму открыт (197): уволен до 28.09, когда вход ещё не
 * закрывался, или закрыть не удалось. Требует действия — красная строка, и
 * крестиком не прячется: пока вход открыт, уволенный читает фирму.
 */
export function dismissedAccessReminders(rows: readonly DismissedWithAccess[]): Reminder[] {
  return rows.map((r) => ({
    key: `dismissed-access-${r.employee_id}`,
    category: "security",
    title: r.full_name,
    detail: "",
    detailKey: "remDismissedAccessOpen",
    href: "/settings/team",
    severity: "red",
    actionRequired: true,
  }));
}
