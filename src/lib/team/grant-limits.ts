// Кто какие права может выдать — ЧИСТАЯ логика (145, выровнена с 149).
//
// Право «Команда и права» (`team`) стало выдаваемым, то есть раздавать доступы
// теперь может не только админ. Без ограничения это дыра: человек с `team`
// выдал бы себе всё, чего у него нет, включая админ-область, и сам стал бы
// админом. Правило простое и объяснимое одной фразой:
//
//   выдать можно только то, что есть у тебя самого, и не выше своего уровня;
//   админ-область выдаёт только тот, у кого она уже есть.
//
// Владелец и админ не ограничены ничем — у них есть всё по определению.
//
// ЗЕРКАЛО функции базы `company_set_member_access` (149): база проверяет то же
// самое, потому что функцию зовут и напрямую. Здесь проверка нужна, чтобы
// человек получил отказ ДО письма-приглашения и с понятной причиной. Правило
// меняется в обоих местах сразу:
//   · по каждому ключу набора, кроме admin и ai: растёт уровень — он не выше
//     уровня выдающего (ai_usage «view» тоже требует своего ai_usage «view»);
//   · ai с обратной семантикой: ключа нет = ИИ разрешён. Если у выдающего ИИ
//     выключен («none»), то снять «none» или завести нового человека без
//     «none» — значит выдать ИИ;
//   · admin пропускается: его значение за не-владельца сохраняет сам вызов;
//   · `team` не-админ не повышает НИКОГДА, даже имея его сам: иначе цепочка
//     через второго человека — petru (fleet, team) даёт ciprian (fleet,
//     inspection) team, и ciprian поднимает petru inspection. База: 'team_grant_admin_only'.
import type { ModuleAccess } from "@/types/database";

/** Ранг уровня, как `access_rank` в базе: чего нет — 0. */
function rank(level: unknown): number {
  return level === "edit" ? 2 : level === "view" ? 1 : 0;
}

export interface GrantCheck {
  ok: boolean;
  /** Ключи, которые выдающий не вправе дать: их и называем человеку. */
  tooMuch: string[];
  /** Пытается выдать админ-область, не имея её. */
  adminEscalation: boolean;
  /** Не-админ повышает право «Команда и права» — это делает только админ. */
  teamAdminOnly: boolean;
}

export interface GrantOptions {
  /**
   * Человек новый для компании (приглашение). Для ИИ это важно: у нового
   * отсутствие «none» — это выдача ИИ, у существующего без «none» — «оставить
   * как было».
   */
  targetIsNew?: boolean;
}

/**
 * Можно ли выдать `next`, имея `granter`.
 *
 * Сравниваем только то, что РАСТЁТ: отобрать право всегда можно, это не
 * повышение. Иначе человек не смог бы убрать доступ, которого у него нет.
 */
export function checkGrant(
  granter: { access: ModuleAccess; isOwner: boolean },
  next: ModuleAccess,
  previous: ModuleAccess = {},
  options: GrantOptions = {},
): GrantCheck {
  const full = granter.isOwner || granter.access.admin === "edit";
  const tooMuch: string[] = [];
  const adminEscalation = next.admin === "edit" && previous.admin !== "edit" && !full;

  if (full) return { ok: !adminEscalation, tooMuch, adminEscalation, teamAdminOnly: false };

  const own = granter.access as Record<string, unknown>;
  const want = next as Record<string, unknown>;
  const had = previous as Record<string, unknown>;

  const teamAdminOnly = rank(want.team) > rank(had.team);

  for (const key of Object.keys(want)) {
    if (key === "admin" || key === "ai" || key === "team") continue;
    if (rank(want[key]) <= rank(had[key])) continue; // не растёт — это не выдача
    if (rank(want[key]) > rank(own[key])) tooMuch.push(key);
  }

  // ИИ: у выдающего выключен, у цели после сохранения включён, и раньше его у
  // цели не было (новый человек или стоял «none»).
  if (
    granter.access.ai === "none" &&
    next.ai !== "none" &&
    (options.targetIsNew || previous.ai === "none")
  ) {
    tooMuch.push("ai");
  }

  return {
    ok: tooMuch.length === 0 && !adminEscalation && !teamAdminOnly,
    tooMuch,
    adminEscalation,
    teamAdminOnly,
  };
}

/** Ключ словаря с причиной отказа `checkGrant`; `null` — выдать можно. */
export function grantRefusalKey(check: GrantCheck): string | null {
  if (check.ok) return null;
  if (check.teamAdminOnly) return "errTeamGrantAdminOnly";
  // ИИ — отдельной причиной (QA 28.09, дефект 9): общий текст «выдать можно
  // только то, что есть у тебя» не подсказывает, что дело в селекте
  // «ИИ-ассистент», ведь ни одного раздела выше своего человек не выбирал.
  if (check.tooMuch.includes("ai") && !check.adminEscalation) return "errGrantAiOff";
  return "errGrantTooMuch";
}

/**
 * Стартовый набор прав в форме приглашения. Пустой набор — это ИИ ВКЛЮЧЁН
 * (обратная семантика ключа `ai`), поэтому выдающий, у которого ИИ выключен,
 * без этой подстановки получал гарантированный отказ `checkGrant` (targetIsNew).
 */
export function inviteInitialAccess(ceiling: ModuleAccess | null | undefined): ModuleAccess {
  return ceiling?.ai === "none" ? { ai: "none" } : {};
}

/** Члены, которых держатель права без админа не трогает (149). */
export type TargetRefusal = "errOwnAccess" | "errOwnerProtected" | "errAdminProtected" | "errMemberOtherLocation";

/**
 * Можно ли не-админу работать с этим человеком: не с собой, не с владельцем, не
 * с админом, и только если человек состоит хотя бы в одной из его локаций.
 * Зеркало `company_target_or_raise` (149); `null` — можно.
 *
 * `accountWide` — действие на весь аккаунт (отключить, удалить): человек должен
 * состоять ТОЛЬКО в локациях вызывающего, иначе он отключил бы и чужие локации.
 * `target.depotIds` — ВСЕ членства человека в компании, не только видимые.
 */
export function checkTarget(
  caller: { userId: string; depotIds: string[]; full: boolean },
  target: { userId: string; isOwner: boolean; access: ModuleAccess; depotIds: string[] },
  options: { accountWide?: boolean } = {},
): TargetRefusal | null {
  if (caller.full) return null;
  if (target.userId === caller.userId) return "errOwnAccess";
  if (target.isOwner) return "errOwnerProtected";
  if (target.access.admin === "edit") return "errAdminProtected";
  if (target.depotIds.length > 0 && !target.depotIds.some((d) => caller.depotIds.includes(d))) {
    return "errMemberOtherLocation";
  }
  if (options.accountWide && target.depotIds.some((d) => !caller.depotIds.includes(d))) {
    return "errMemberOtherLocation";
  }
  return null;
}
