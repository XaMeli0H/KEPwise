// Гард и журнал команд KEPgeo — общие для карточки (этап 2) и этапов 3–6.
// НЕ "use server": экспорт отсюда — обычные функции сервера, не действия.
import "server-only";
import { ActionError } from "@/lib/actions/action-error";
import {
  assertCanWrite,
  getSessionContext,
  hasModuleAccess,
  hasModuleEditRight,
  refuseEdit,
} from "@/lib/auth/session";
import { isAllScope, scopeGrantsEdit, scopeOrgIds as sessionScopeOrgIds } from "@/lib/auth/scope";
import { createAdminClient } from "@/lib/supabase/admin";
import {
  createKepgeoCall,
  createKepgeoCommands,
  KepgeoApiError,
  type KepgeoCall,
  type KepgeoCommands,
} from "@/lib/telematics/kepgeo";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { finishCommandLog } from "@/lib/telematics/kepgeo-log";
import { parseCreds, trimMessage } from "@/lib/telematics/sync-server";
import type { TelematicsConfig } from "@/lib/telematics/types";
import type { KepgeoCommand, KepgeoCommandOutcome, SessionContext } from "@/types/database";

export interface PositionRow {
  organization_id: string;
  external_id: string;
  plate: string;
  vehicle_id: string | null;
  lat: number;
  lon: number;
}

export interface VehicleContext {
  session: SessionContext;
  row: PositionRow;
  commands: KepgeoCommands;
}

/**
 * Уровень гарда: `view` — чтение (адрес, ETA), `edit` — команда с биллингом,
 * `undo` — право «изменять» БЕЗ биллинга: действия, которые только снижают
 * вред и должны работать при read_only подписки (решение 9 и его расширение
 * /qa 26.09): разблокировать, убрать ночной график, посмотреть и отозвать
 * ссылку клиенту. Новое действие на этот уровень — только если оно ничего не
 * добавляет, а убирает.
 */
export type GuardLevel = "view" | "edit" | "undo";

/**
 * Чьими машинами человек командует с этого экрана. Обычная локация — только своими
 * (право проверено по ней). «Hauptstandort» (29.10, владелец: общее KEPgeo в основной) —
 * машинами всех депо, где есть право «KEPgeo»; для записи — где оно «изменять»
 * именно в депо машины: право головной чужое депо не открывает.
 */
export function kepgeoOrgIds(session: SessionContext, level: GuardLevel): string[] {
  const ids = sessionScopeOrgIds(session, "kepgeo");
  if (level === "view" || !isAllScope(session)) return ids;
  return ids.filter((id) => scopeGrantsEdit(session, id, "kepgeo"));
}

/**
 * Гард уровня. `perVehicle` — действие, которое ПОСЛЕ гарда сверяет каждую машину с её
 * депо (команда машине, массовый ночной график): в «Hauptstandort» ему хватает права
 * «изменять» хотя бы в одном депо. Всем прочим действиям фирмы (зоны, настройки) —
 * право в активной организации, как всегда: иначе «изменять» в одном депо открыло бы
 * из «Hauptstandort» правку того, что принадлежит всей фирме (ревью безопасности 29.10).
 */
function assertLevel(session: SessionContext, level: GuardLevel, perVehicle: boolean): void {
  if (level === "view") return;
  const may =
    perVehicle && isAllScope(session) ? kepgeoOrgIds(session, level).length > 0 : hasModuleEditRight(session, "kepgeo");
  if (!may) throw refuseEdit(session);
  if (level === "edit") assertCanWrite(session);
}

/**
 * Наблюдатель платформы без сессии поддержки: чтение точек из базы — да,
 * запросы к провайдеру от имени фирмы (адрес, ETA, история, события, график) —
 * нет: они тратят её лимит. Отказ — своим кодом, а не «нет прав, выдаёт
 * администратор компании»: права ему никто не выдаст, нужен режим поддержки (R1).
 */
export const OBSERVER_DENIED = "kgObserverSupportOnly";

/** Может ли человек слать запросы к провайдеру от имени фирмы (не наблюдатель без поддержки). */
export function canQueryProvider(session: Pick<SessionContext, "observerMode" | "supportMode">): boolean {
  return !(session.observerMode && !session.supportMode);
}

export async function vehicleContext(externalId: string, level: GuardLevel): Promise<VehicleContext> {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "kepgeo")) throw new ActionError("Forbidden");
  // Наблюдатель платформы без сессии поддержки: чтение точек — да, любые
  // запросы к провайдеру от имени фирмы (адрес, ETA, команды) — нет.
  if (!canQueryProvider(session)) throw new ActionError(OBSERVER_DENIED);
  assertLevel(session, level, true);
  if (typeof externalId !== "string" || !externalId || externalId.length > 64) throw new ActionError("notFound");

  const connOrgId = session.company?.id ?? session.organization.id;
  if (!(await kepgeoEnabledFor(connOrgId))) throw new ActionError("Forbidden");

  const admin = createAdminClient();
  const [{ data: conn }, { data: row }] = await Promise.all([
    admin
      .from("telematics_connections")
      .select("provider, enabled, config")
      .eq("organization_id", connOrgId)
      .maybeSingle(),
    // Машина — из точек того, что человек видит на экране: активная организация,
    // в «Hauptstandort» — депо с правом «KEPgeo». Депо не командует машинами
    // соседнего депо, даже зная veh_N. `limit(1)`: ключ уникален в организации,
    // а организаций в общем виде несколько.
    admin
      .from("vehicle_positions")
      .select("organization_id, external_id, plate, vehicle_id, lat, lon")
      .in("organization_id", kepgeoOrgIds(session, "view"))
      .eq("external_id", externalId)
      .limit(1)
      .maybeSingle(),
  ]);
  if (!conn || !conn.enabled || conn.provider !== "kepgeo") throw new ActionError("kgErrNotConnected");
  if (!row) throw new ActionError("notFound");
  // Машину видно, а «изменять» в её депо нет: отказ правом, а не «не найдена».
  if (level !== "view" && !kepgeoOrgIds(session, level).includes(row.organization_id as string)) throw refuseEdit(session);

  const commands = createKepgeoCommands(
    (conn.config ?? {}) as TelematicsConfig,
    await parseCreds(connOrgId),
    { userId: session.userId, email: session.email },
  );
  return { session, row: row as PositionRow, commands };
}

/** Исключение драйвера → код для человека. Сырой текст остаётся в журнале команд. */
export function toActionError(e: unknown): ActionError {
  if (e instanceof ActionError) return e;
  if (e instanceof KepgeoApiError) {
    switch (e.deny) {
      case "key": return new ActionError("kgErrKey");
      case "disabled": return new ActionError("kgErrRoomDisabled");
      case "expired": return new ActionError("kgErrRoomExpired");
      case "rate": return new ActionError("kgErrRate");
      case "forbidden": return new ActionError("kgErrForeign");
      default: return new ActionError("kgErrProvider");
    }
  }
  const msg = e instanceof Error ? e.message : "";
  if (msg.includes("Timeout")) return new ActionError("kgErrNoAnswer");
  console.error("[kepgeo command]", e);
  return new ActionError("kgErrProvider");
}

/**
 * Команда с записью в журнал: строка `pending` до вызова, исход после —
 * сервисным ключом, только по id (триггер 183 пускает ровно этот переход).
 * Упавший вызов оставляет исход `error` с текстом, а не строку без следа.
 */
export async function logged<T>(
  ctx: VehicleContext,
  command: KepgeoCommand,
  run: () => Promise<{ result: T; outcome: KepgeoCommandOutcome; message: string }>,
): Promise<T> {
  const admin = createAdminClient();
  const { data: entry, error: insertError } = await admin
    .from("kepgeo_command_log")
    .insert({
      organization_id: ctx.row.organization_id,
      vehicle_id: ctx.row.vehicle_id,
      external_id: ctx.row.external_id,
      plate: ctx.row.plate,
      command,
      actor_user_id: ctx.session.userId,
      actor_name: ctx.session.profile?.full_name || ctx.session.email,
    })
    .select("id")
    .single();
  // Журнал не записался — команду не шлём: действие без следа хуже несделанного.
  if (insertError || !entry) throw new ActionError("kgErrLog");

  const finish = (outcome: KepgeoCommandOutcome, message: string) => finishCommandLog(admin, entry.id as string, outcome, message);
  try {
    const { result, outcome, message } = await run();
    await finish(outcome, message);
    return result;
  } catch (e) {
    await finish("error", trimMessage(e));
    throw toActionError(e);
  }
}


export interface FirmContext {
  session: SessionContext;
  /** Организация подключения (компания; у депо — родитель). */
  connOrgId: string;
  config: TelematicsConfig;
  call: KepgeoCall;
}

/**
 * Гард без машины — для списков и настроек фирмы (события, зоны, отчёты,
 * трекеры). Те же уровни, что у `vehicleContext`; `timeoutMs` — чтение
 * истории может быть долгим, но команд тут нет.
 */
export async function firmContext(
  level: GuardLevel,
  timeoutMs?: number,
  /** Только для действий, что затем сверяют каждую машину с правом в её депо (saveSchedules). */
  opts: { perVehicle?: boolean } = {},
): Promise<FirmContext> {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "kepgeo")) throw new ActionError("Forbidden");
  if (!canQueryProvider(session)) throw new ActionError(OBSERVER_DENIED);
  assertLevel(session, level, opts.perVehicle === true);
  const connOrgId = session.company?.id ?? session.organization.id;
  if (!(await kepgeoEnabledFor(connOrgId))) throw new ActionError("Forbidden");
  const { data: conn } = await createAdminClient()
    .from("telematics_connections")
    .select("provider, enabled, config")
    .eq("organization_id", connOrgId)
    .maybeSingle();
  if (!conn || !conn.enabled || conn.provider !== "kepgeo") throw new ActionError("kgErrNotConnected");
  const config = (conn.config ?? {}) as TelematicsConfig;
  const call = createKepgeoCall(config, await parseCreds(connOrgId), { userId: session.userId, email: session.email }, timeoutMs);
  return { session, connOrgId, config, call };
}

// ═══ Поле зрения: чьи машины видит экран ══════════════════════════════════

/**
 * Одно правило для событий, отчётов и зон (стыки этапов 3–6, 26.09): активная
 * организация — компания (у неё подключение) → точки ВСЕХ организаций компании
 * (сама и депо, `company_org_ids`): ответ комнаты общий, и компания видит свой
 * парк целиком. Активная — депо → только её собственные точки: соседнее депо
 * депо не касается. Зовётся после гарда; читает сервисным ключом.
 */
export function isDepotScope(activeOrgId: string, connOrgId: string): boolean {
  return activeOrgId !== connOrgId;
}

export async function scopeOrgIds(activeOrgId: string, connOrgId: string): Promise<string[]> {
  if (isDepotScope(activeOrgId, connOrgId)) return [activeOrgId];
  const { data } = await createAdminClient().rpc("company_org_ids", { p_company: connOrgId });
  return [...new Set([connOrgId, ...((data ?? []) as string[])])];
}

/** Точки в поле зрения активной организации: veh_N, госномер, сшивка с парком, координаты. */
export async function scopePositions(activeOrgId: string, connOrgId: string): Promise<PositionRow[]> {
  const orgIds = await scopeOrgIds(activeOrgId, connOrgId);
  const { data } = await createAdminClient()
    .from("vehicle_positions")
    .select("organization_id, external_id, plate, vehicle_id, lat, lon")
    .in("organization_id", orgIds)
    .order("plate");
  return (data ?? []) as PositionRow[];
}
