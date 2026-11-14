// Данные раздела «Команда» — общие для вкладок «Люди» и «Права» (редизайн
// 29.09, вариант 1). Раньше жили в одной странице /settings/team; логика та же,
// вынесена без изменений, чтобы две вкладки не разошлись в правилах.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { emailsByUserIds, type AccountEmail } from "@/lib/auth/user-emails";
import { canWrite, canEditModule, isAdmin, isOwner } from "@/lib/auth/session";
import { explainDbError } from "@/lib/actions/explain-error";
import { checkTarget } from "@/lib/team/grant-limits";
import { dismissedWithOpenAccess } from "@/lib/team/dismissed-access";
import { kepgeoFlagFor } from "@/lib/telematics/positions-query";
import { getResponsibilities } from "@/lib/responsibilities/query";
import { chatAvatarRows } from "@/lib/chat/avatars-server";
import { employeePhotoHref } from "@/lib/personnel/photo-href";
import type { ModuleAccess, OrganizationMember, Profile, SessionContext } from "@/types/database";

export type TeamMember = OrganizationMember & { depotIds: string[] };

export type TeamData = {
  members: TeamMember[];
  inactive: TeamMember[];
  profileById: Map<string, Profile>;
  employeeByUserId: Map<string, { id: string; full_name: string }>;
  /** user_id → адрес фото из карточки сотрудника (27.10): то же фото и правило, что в чате. */
  photoHrefByUserId: Map<string, string>;
  dismissedOpen: Set<string>;
  emailById: Map<string, string>;
  acceptedById: Map<string, boolean>;
  /** user_id → был хотя бы один вход. Почту входа админ меняет только тому, у кого его не было (13.11). */
  signedInById: Map<string, boolean>;
  /** member_id активной локации → направления, за которые он отвечает. */
  respByMember: Map<string, string[]>;
  readOnly: boolean;
  canEdit: boolean;
  full: boolean;
  viewerIsOwner: boolean;
  hiddenModules: string[];
  grantCeiling: ModuleAccess | null;
  /** Почему строку этого человека менять нельзя (своя, админ, владелец, чужая локация). */
  lockOf: (m: TeamMember) => ReturnType<typeof checkTarget>;
};

export async function loadTeam(session: SessionContext): Promise<{ error: string } | TeamData> {
  const org = session.organization!;
  // Право «KEPgeo» предлагаем только фирме, которую включила платформа (180):
  // иначе админ раздаёт право, которое ничего не открывает.
  const hiddenModules = (await kepgeoFlagFor(session.company?.id ?? org.id)) ? [] : ["kepgeo"];
  const supabase = await createClient();

  // Команда — на уровне компании (127): человек → его депо. Строка членства
  // для действий берётся из активного депо, если он там есть, иначе первая.
  const depotIds = session.depots.map((d) => d.id);
  const { data: companyRows, error: companyErr } = await supabase.rpc("company_members", { p_company: session.company!.id });
  // Отказ функции (нет прав на компанию) — не «в компании никого», но и не 500:
  // человек должен прочитать, в чём дело (B1, прогон 14.09).
  if (companyErr) {
    console.error("[settings/team] company_members:", companyErr.message);
    const reason = explainDbError(companyErr, "errTeamLoadFailed");
    return { error: reason === "errNoRightsHere" ? "errNoRightsHere" : "errTeamLoadFailed" };
  }
  const readOnly = !canWrite(session);
  // Право «просмотр» открывает список, но не правку (B3). Админ — всегда правка.
  const canEdit = !readOnly && canEditModule(session, "team");
  const full = isAdmin(session);
  const myDepots = session.depots.map((d) => d.id);
  type CompanyMemberRow = {
    user_id: string; is_owner: boolean; is_active: boolean; module_access: OrganizationMember["module_access"];
    ai_model: string | null; depot_ids: string[]; member_ids: string[]; created_at: string;
  };
  const toMember = (r: CompanyMemberRow): TeamMember => {
    const at = r.depot_ids.indexOf(org.id);
    return {
      id: at >= 0 ? r.member_ids[at] : r.member_ids[0],
      organization_id: at >= 0 ? org.id : r.depot_ids[0],
      user_id: r.user_id,
      is_owner: r.is_owner,
      module_access: r.module_access ?? {},
      ai_model: r.ai_model,
      is_active: r.is_active,
      created_at: r.created_at,
      depotIds: r.depot_ids,
    };
  };
  const allRows = (companyRows ?? []) as CompanyMemberRow[];
  const members = allRows.filter((r) => r.is_active).map(toMember);
  // Отключённые — отдельным списком с кнопкой «Включить снова» (128).
  const inactive = allRows.filter((r) => !r.is_active).map(toMember);

  // Профили, привязки к сотрудникам, почты и ответственные — одной волной (L, 27.09).
  const userIds = allRows.map((r) => r.user_id);
  const [{ data: profileRows }, { data: linkedEmployees }, accounts, responsibilities, avatars] = await Promise.all([
    supabase.from("profiles").select("*").in("id", userIds),
    // Привязки к сотрудникам: user_id → сотрудник (для метки «Сотрудник: {name}»),
    // по всем депо компании.
    supabase
      .from("employees")
      .select("id, user_id, full_name, archived_at, termination_type")
      .in("organization_id", depotIds)
      .not("user_id", "is", null),
    // Логины (email) и статус приглашения — из auth.users через сервисный клиент,
    // ровно по людям команды (M8). confirmed_at === null — «приглашение ещё не
    // принято»: по этому признаку GoTrue решает, сработает ли повторный invite.
    (async () => {
      try {
        return await emailsByUserIds(createAdminClient(), userIds);
      } catch {
        // нет service-role ключа — просто не показываем email и статус
        return new Map<string, AccountEmail>();
      }
    })(),
    // Ответственные — у активной локации (как на вкладке «Ответственные»).
    getResponsibilities(org.id),
    // Фото людей — из карточек сотрудников, служебным ключом по правилу чата (владелец
    // 17.10: фото коллег видят все роли). Без ключа — пустая карта, список покажет инициалы.
    chatAvatarRows(org, userIds),
  ]);
  const respByMember = new Map<string, string[]>();
  for (const r of responsibilities) respByMember.set(r.member_id, [...(respByMember.get(r.member_id) ?? []), r.category]);

  return {
    members,
    inactive,
    profileById: new Map(((profileRows ?? []) as Profile[]).map((p) => [p.id, p])),
    employeeByUserId: new Map(
      (linkedEmployees ?? []).map((e) => [e.user_id as string, { id: e.id as string, full_name: e.full_name as string }]),
    ),
    photoHrefByUserId: new Map([...avatars].map(([userId, a]) => [userId, employeePhotoHref(a.employeeId, a.photoPath)])),
    // Уволен, а вход открыт (197): метка только если ни одной действующей записи
    // в компании у аккаунта нет — переехавшему в другую локацию вход нужен.
    dismissedOpen: dismissedWithOpenAccess(
      (linkedEmployees ?? []) as { user_id: string; archived_at: string | null; termination_type: string | null }[],
    ),
    emailById: new Map([...accounts].map(([id, a]) => [id, a.email])),
    acceptedById: new Map([...accounts].map(([id, a]) => [id, a.confirmed])),
    signedInById: new Map([...accounts].map(([id, a]) => [id, a.signedIn])),
    respByMember,
    readOnly,
    canEdit,
    full,
    // Галочку «Администрирование» видит владелец и платформа: база (177) и
    // действие (team.ts) им обоим это разрешают, без платформы экран её прятал.
    viewerIsOwner: isOwner(session) || Boolean(session.isPlatformAdmin),
    hiddenModules,
    // Потолок кнопки «Выдать все права»: у не-админа — его собственные права.
    grantCeiling: full ? null : (session.membership?.module_access ?? {}),
    // Строка, которую не-админ не трогает (149): себя, владельца, админа.
    lockOf: (m) =>
      checkTarget(
        { userId: session.userId, depotIds: myDepots, full },
        { userId: m.user_id, isOwner: m.is_owner, access: m.module_access ?? {}, depotIds: m.depotIds },
      ),
  };
}
