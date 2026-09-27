// src/lib/personnel/dismissal-access-server.ts — уволенный теряет вход в фирму (197).
//
// Решение владельца 28.09: в день, когда человек уходит в архив по увольнению,
// его аккаунт отключается в ЭТОЙ компании (как «Отключить» в «Команде и
// правах»), история остаётся. Считает и отключает функция базы
// `close_access_on_dismissal` — одна правда для действия увольнения и ночной
// задачи; здесь только вызов и перевод её ответа.
//
// Зовётся служебным клиентом ПОСЛЕ гарда вызывающего: функция закрыта для
// authenticated, иначе любой член фирмы мог бы отключить любого.
import type { createAdminClient } from "@/lib/supabase/admin";
import { isAdmin } from "@/lib/auth/session";
import { checkTarget } from "@/lib/team/grant-limits";
import type { ModuleAccess, SessionContext } from "@/types/database";

type AdminDb = ReturnType<typeof createAdminClient>;

export type DismissalAccessStatus =
  | "closed"
  | "will_close"
  | "not_found"
  | "no_account"
  | "no_access"
  | "still_employed"
  | "platform_admin"
  | "owner"
  | "last_admin"
  /**
   * Вход НЕ закрыт намеренно: увольнял не-админ, а цель — человек, которого он
   * в «Команде и правах» тронуть не может (админ, держатель права «Команда и
   * права», человек из чужих локаций; правило 149). Увольнение проведено, вход
   * закрывает админ — он видит человека в напоминаниях.
   */
  | "held"
  | "error";

/**
 * Отказ увольнению ДО архива: владелец и последний админ. Закрыть их вход нельзя
 * (фирма осталась бы без человека, способного вернуть доступ), а уволить, оставив
 * вход открытым, — нарушить решение владельца. Поэтому человеку говорим, что
 * сделать сначала, и не увольняем наполовину.
 */
export function dismissalAccessRefusal(status: DismissalAccessStatus, callerIsAdmin = true): string | null {
  // Совет «отвяжи аккаунт» / «дай права админа другому» выполним только для
  // админа (R2, /qa 28.09): кадровику без админ-области называем, кого просить.
  if (status === "owner") return callerIsAdmin ? "errDismissOwnerAccount" : "errDismissOwnerAccountAsk";
  if (status === "last_admin") return callerIsAdmin ? "errDismissLastAdmin" : "errDismissLastAdminAsk";
  return null;
}

/** Вход закрыть требовалось, но он остался открытым: админу нужна подсказка. */
export function accessLeftOpen(status: DismissalAccessStatus): boolean {
  return status === "error" || status === "owner" || status === "last_admin" || status === "held";
}

/** Причина, по которой не-админ не закрывает вход уволенного; `null` — закрывает. */
export type DismissalHold =
  | "errOwnAccess"
  | "errOwnerProtected"
  | "errAdminProtected"
  | "errMemberOtherLocation"
  | "errTeamHolderProtected"
  | "error";

/**
 * Правило цели «Команды и прав» (149) для закрытия входа при увольнении (SEC1a,
 * /qa 28.09). Закрытие входа — действие на весь аккаунт: без этого правила
 * кадровик без админ-области отключал увольнением админа фирмы, держателя
 * «Команды и прав» или человека из локаций, куда у него доступа нет, — то есть
 * делал то, что в «Команде и правах» ему прямо запрещено. Держатель «Команды и
 * прав» добавлен сверх 149: он раздаёт права, и снимать ему вход — дело админа.
 * Без I/O: вход — уже прочитанные членства человека в компании.
 */
export function dismissalHoldReason(
  caller: { userId: string; depotIds: string[]; full: boolean },
  target: { userId: string; memberships: { organization_id: string; is_owner: boolean; module_access: ModuleAccess | null }[] },
): DismissalHold | null {
  if (caller.full) return null;
  if (target.memberships.length === 0) return null;
  const isOwnerTarget = target.memberships.some((m) => m.is_owner);
  // Права одни на компанию (127) — любая строка годится; берём самые широкие.
  const access: ModuleAccess =
    target.memberships.find((m) => m.module_access?.admin === "edit")?.module_access ??
    target.memberships[0].module_access ??
    {};
  const refusal = checkTarget(
    caller,
    { userId: target.userId, isOwner: isOwnerTarget, access, depotIds: target.memberships.map((m) => m.organization_id) },
    { accountWide: true },
  );
  if (refusal) return refusal;
  if (target.memberships.some((m) => m.module_access?.team === "edit")) return "errTeamHolderProtected";
  return null;
}

/**
 * Можно ли ЭТОМУ человеку закрыть вход уволенного. Админ — всегда; не-админ —
 * по правилу цели (см. `dismissalHoldReason`). Служебным ключом после гарда
 * действия: членства человека в чужих локациях RLS вызывающему не покажет, а
 * правило «на весь аккаунт» без них не отличит своего от чужого. Сбой чтения —
 * `"error"`: вход НЕ закрываем (отключить админа по ошибке хуже, чем оставить
 * вход открытым, — его админ увидит в напоминаниях).
 */
export async function dismissalAccessHold(
  db: AdminDb,
  session: SessionContext,
  employeeId: string,
): Promise<DismissalHold | null> {
  if (isAdmin(session)) return null;
  const { data: emp, error: eErr } = await db.from("employees").select("user_id").eq("id", employeeId).maybeSingle();
  if (eErr) {
    console.error("[dismissal-access] hold: employee", eErr.message);
    return "error";
  }
  const userId = (emp?.user_id as string | null | undefined) ?? null;
  if (!userId) return null;
  const companyId = session.company?.id;
  if (!companyId) return "error";
  const { data: orgs, error: oErr } = await db
    .from("organizations")
    .select("id")
    .or(`id.eq.${companyId},parent_id.eq.${companyId}`);
  const orgIds = (orgs ?? []).map((o) => o.id as string);
  const { data: rows, error: mErr } = orgIds.length
    ? await db
        .from("organization_members")
        .select("organization_id, is_owner, module_access")
        .eq("user_id", userId)
        .in("organization_id", orgIds)
    : { data: [], error: null };
  if (oErr || mErr) {
    console.error("[dismissal-access] hold: members", oErr?.message ?? mErr?.message);
    return "error";
  }
  type Row = { organization_id: string; is_owner: boolean | null; module_access: ModuleAccess | null };
  return dismissalHoldReason(
    { userId: session.userId, depotIds: session.depots.map((d) => d.id), full: false },
    {
      userId,
      memberships: ((rows ?? []) as Row[]).map((m) => ({
        organization_id: m.organization_id,
        is_owner: Boolean(m.is_owner),
        module_access: m.module_access,
      })),
    },
  );
}

async function call(db: AdminDb, employeeId: string, apply: boolean, actorId: string | null): Promise<DismissalAccessStatus> {
  const { data, error } = await db.rpc("close_access_on_dismissal", {
    p_employee: employeeId,
    p_apply: apply,
    p_actor: actorId,
  });
  if (error) {
    console.error("[dismissal-access]", apply ? "close" : "check", error.message);
    return "error";
  }
  return (data as DismissalAccessStatus | null) ?? "error";
}

/** Что будет с входом при увольнении — без изменений. */
export function checkDismissalAccess(db: AdminDb, employeeId: string): Promise<DismissalAccessStatus> {
  return call(db, employeeId, false, null);
}

/** Закрыть вход уволенного (человек уже в архиве). `actorId` null — ночная задача. */
export function closeDismissalAccess(db: AdminDb, employeeId: string, actorId: string | null): Promise<DismissalAccessStatus> {
  return call(db, employeeId, true, actorId);
}
