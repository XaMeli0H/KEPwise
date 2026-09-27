"use server";

// Хост-управление KEPgeo из кабинета платформы (`/platform/kepgeo`, спек
// 2026-09-26, этап H): фирмы ↔ комнаты Telematic, ключи `/v1`, склад трекеров и
// их раздача. Каждое действие — `requirePlatform()` (роль + админский хост),
// каждая запись в базу — служебным ключом (RLS иначе молча теряет UPDATE чужой
// организации), каждое действие — строкой в `platform_access_log`.
//
// Отказы Telematic (`409 {reason}`) возвращаются кодами словаря `kgHost…` плюс
// сырой причиной: экран говорит словами «реле поднято», «лимит фирмы», а не
// «Ошибка». Ручной ввод ключа (`setOrgKepgeo` в platform.ts) остаётся резервным
// путём на случай недоступного Telematic.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { requirePlatform } from "@/lib/auth/platform-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import { getOrgSecret, invalidateOrgSecretCache } from "@/lib/platform/secrets";
import { hasKepgeoKey } from "@/lib/telematics/kepgeo-key";
import { clearCompanyPositions } from "@/lib/telematics/positions-sync";
import {
  assertLinkedBothWays,
  connectRoom,
  findOrgRoom,
  ownRoomOrThrow,
  parseRenamedFrom,
  restoreNameOnUnlink,
  roomLogReason,
  roomNamePatch,
  rotateKey,
} from "@/lib/telematics/kepgeo-connect";
import {
  KepgeoHostError,
  hostErrorParts,
  kepgeoHost,
  type HostActor,
  type KepgeoHostClient, resolveHostBaseUrl } from "@/lib/telematics/kepgeo-host";
import type { SessionContext } from "@/types/database";

/**
 * Адрес KEPgeo для подключения фирмы — тот же, что у хоста (`/v1` и `/h1` живут на одной
 * площадке): на стенде это локальный Telematic, в бою api.kepgeo.de. Фирме адрес не показываем.
 */
const kepgeoBaseUrl = () => resolveHostBaseUrl();
const PAGE = "/platform/kepgeo";

export type KepgeoHostResult =
  | { ok: true; info?: string }
  | { ok: false; error: string; reason?: string | null };

type Admin = ReturnType<typeof createAdminClient>;

interface CompanyRow {
  id: string;
  name: string;
  parent_id: string | null;
  kepgeo_enabled: boolean;
  kepgeo_room_id: number | null;
}

/** Стандартный отказ из любой ошибки: код хоста как есть, остальное — «error». */
function fail(e: unknown): KepgeoHostResult {
  const { error, reason } = hostErrorParts(e);
  if (error === "error") console.error("[platform/kepgeo]", e);
  return { ok: false, error, reason };
}

function actorOf(session: SessionContext): HostActor {
  return { userId: session.userId, email: session.email };
}

/** Компания (не депо): подключение KEPgeo живёт у неё (спек 25.09). */
async function companyOrThrow(admin: Admin, orgId: string): Promise<CompanyRow> {
  const { data } = await admin
    .from("organizations")
    .select("id, name, parent_id, kepgeo_enabled, kepgeo_room_id")
    .eq("id", orgId)
    .maybeSingle();
  if (!data) throw new ActionError("notFound");
  const org = data as CompanyRow;
  if (org.parent_id) throw new ActionError("orgKepgeoDepot");
  return org;
}

async function logAction(admin: Admin, session: SessionContext, orgId: string | null, action: string, reason?: string): Promise<void> {
  await admin.from("platform_access_log").insert({
    admin_user_id: session.userId,
    organization_id: orgId,
    action,
    reason: reason ?? null,
  });
}

/** Ключ `/v1` фирмы — в её секрет телематики. Бросает при отказе: вызывающий отзовёт ключ. */
async function saveOrgKey(admin: Admin, session: SessionContext, orgId: string, key: string): Promise<void> {
  const { error } = await admin.from("organization_secrets").upsert(
    {
      organization_id: orgId,
      name: "TELEMATICS_CREDENTIALS",
      value: JSON.stringify({ apiKey: key }),
      updated_by: session.userId,
      updated_at: new Date().toISOString(),
    },
    { onConflict: "organization_id,name" },
  );
  if (error) throw new Error(error.message);
  invalidateOrgSecretCache();
}

async function saveRoomId(admin: Admin, orgId: string, roomId: number | null): Promise<void> {
  const { error } = await admin.from("organizations").update({ kepgeo_room_id: roomId }).eq("id", orgId);
  // 23505 — уникальный индекс 183: эта комната уже у другой фирмы.
  if (error) throw error.code === "23505" ? new KepgeoHostError("kgHostOrgTaken", 409, "org-taken") : new Error(error.message);
}

/**
 * Флаг + подключение, как `setOrgKepgeo`. Старый статус ошибки синка («нет
 * ключа», 401) сбрасываем: с новым ключом он протух, а таблица фирм читала бы
 * его как «ключ отозван» до следующего крона (стенд 26.09). «Последний синк»
 * остаётся.
 */
async function enableLocally(admin: Admin, orgId: string): Promise<void> {
  const { error: connError } = await admin.from("telematics_connections").upsert(
    {
      organization_id: orgId,
      provider: "kepgeo",
      enabled: true,
      config: { baseUrl: kepgeoBaseUrl() },
      // Колонки 179 — `text not null default ''`: сброс статуса — пустая
      // строка, не null. С null upsert падал, и «Подключить»/«Включить»
      // не работали ни у одной фирмы (аудит 27.09, H1). Сторож —
      // platform-kepgeo.connect.test.ts.
      positions_status: "",
      positions_message: "",
      positions_error_at: null,
    },
    { onConflict: "organization_id" },
  );
  if (connError) throw new Error(connError.message);
  const { error } = await admin.from("organizations").update({ kepgeo_enabled: true }).eq("id", orgId);
  if (error) throw new Error(error.message);
}

/** Гасим, не удаляем: привязки и статусы переживут паузу; точки — нет (они принадлежат ключу). */
async function disableLocally(admin: Admin, orgId: string): Promise<void> {
  await admin.from("telematics_connections").update({ enabled: false }).eq("organization_id", orgId).eq("provider", "kepgeo");
  await clearCompanyPositions(orgId);
  const { error } = await admin.from("organizations").update({ kepgeo_enabled: false }).eq("id", orgId);
  if (error) throw new Error(error.message);
}

/** Провайдер, отличный от KEPgeo и «нет», у подключения фирмы. */
async function otherProviderOf(admin: Admin, orgId: string): Promise<string | null> {
  const { data: conn } = await admin
    .from("telematics_connections")
    .select("provider")
    .eq("organization_id", orgId)
    .maybeSingle();
  const p = (conn?.provider as string | undefined) ?? null;
  return p && p !== "kepgeo" && p !== "none" ? p : null;
}

/** Почта владельца — контакт комнаты в KEPgeo. Не нашли — комната без контакта, это не отказ. */
async function ownerEmail(admin: Admin, orgId: string): Promise<string | null> {
  const { data: owner } = await admin
    .from("organization_members")
    .select("user_id")
    .eq("organization_id", orgId)
    .eq("is_owner", true)
    .maybeSingle();
  if (!owner) return null;
  const { data } = await admin.auth.admin.getUserById(owner.user_id as string);
  return data?.user?.email ?? null;
}

/** Организация по комнате — для журнала действий с трекерами. */
async function orgByRoom(admin: Admin, roomId: number | null): Promise<string | null> {
  if (!roomId) return null;
  const { data } = await admin.from("organizations").select("id").eq("kepgeo_room_id", roomId).maybeSingle();
  return (data?.id as string | undefined) ?? null;
}

/** Общий каркас: гард → служебный клиент → хост → тело; любой сбой — кодом. */
async function run(body: (ctx: { session: SessionContext; admin: Admin; host: KepgeoHostClient }) => Promise<KepgeoHostResult>): Promise<KepgeoHostResult> {
  const session = await requirePlatform();
  let admin: Admin;
  try {
    admin = createAdminClient();
  } catch {
    return { ok: false, error: "serviceKeyMissing" };
  }
  try {
    const host = await kepgeoHost(actorOf(session));
    const result = await body({ session, admin, host });
    revalidatePath(PAGE);
    revalidatePath("/platform");
    return result;
  } catch (e) {
    // Свои коды (notFound, orgKepgeoDepot) — словарные, отдаём как есть;
    // текст базы уходит в reason, экран кабинета его покажет владельцу.
    if (e instanceof ActionError) return { ok: false, error: e.digest };
    return fail(e);
  }
}

// ─── Фирмы ↔ комнаты ────────────────────────────────────────────────────────

/**
 * «Подключить» (спек § 7, порядок без дублей и потерянных ключей):
 * комната по `kepwiseOrgId` → иначе создать и сразу записать `kepgeo_room_id` →
 * ключ, если его нет (не записался — отозвать) → флаг + подключение.
 * Повторный вызов на подключённой фирме ничего не ломает.
 */
export async function connectOrgKepgeo(
  orgId: string,
  input: { deviceLimit?: number; userLimit?: number; replace?: boolean } = {},
): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const org = await companyOrThrow(admin, orgId);
    const otherProvider = await otherProviderOf(admin, orgId);
    // Чужой провайдер (Reveal/Geotab) не перебивается молча: кабинет подтверждает замену явно.
    if (otherProvider && !input.replace) return { ok: false, error: "orgKepgeoOtherProvider", reason: otherProvider };

    const hasKey = !otherProvider && hasKepgeoKey(await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS"));
    const result = await connectRoom(
      host,
      {
        roomId: org.kepgeo_room_id,
        hasKey,
        saveRoomId: (roomId) => saveRoomId(admin, orgId, roomId),
        saveKey: (key) => saveOrgKey(admin, session, orgId, key),
      },
      {
        id: orgId,
        name: org.name,
        contact: await ownerEmail(admin, orgId),
        deviceLimit: Math.max(1, Math.round(input.deviceLimit ?? 10)),
        userLimit: Math.max(1, Math.round(input.userLimit ?? 3)),
      },
    );
    // Точки прежнего ключа — не этого: стираем до первого синка новым.
    if (result.keyIssued) await clearCompanyPositions(orgId);
    // Комната была выключена хостом — «Подключить» её включает: иначе фирма
    // получит подключение, а `/v1` ответит 403 disabled.
    if (result.room.disabled) await host.enableRoom(result.room.id);
    await enableLocally(admin, orgId);
    await logAction(
      admin,
      session,
      orgId,
      result.roomCreated ? "kepgeo_room_create" : input.replace ? "kepgeo_replace" : "kepgeo_enable",
      roomLogReason(result.room.id, result.keyIssued ? ", key issued" : "", result.renamedFrom),
    );
    return { ok: true, info: result.roomCreated ? "kgHostRoomCreated" : result.keyIssued ? "kgHostKeyIssued" : "kgHostConnected" };
  });
}

/**
 * «Привязать к…»: существующая комната (без организации) ← фирма. Ключ НЕ
 * перевыпускается — у пилота он выдан руками; если ключа в секрете нет,
 * «Подключить» выпустит его следующим шагом.
 */
export async function linkOrgRoom(orgId: string, roomId: number): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const org = await companyOrThrow(admin, orgId);
    const room = (await host.listRooms()).find((r) => r.id === roomId);
    if (!room) return { ok: false, error: "kgHostNotFound" };
    if (room.kepwiseOrgId && room.kepwiseOrgId !== orgId) return { ok: false, error: "kgHostOrgTaken" };
    // Своя прежняя комната у фирмы — не теряем молча: сначала связка в базе
    // (уникальный индекс 183 откажет, если комната чужая), потом атрибут в KEPgeo.
    if (org.kepgeo_room_id !== roomId) await saveRoomId(admin, orgId, roomId);
    // Атрибут фирмы и имя комнаты = имя фирмы (28.09) — одним PUT.
    const name = roomNamePatch(room, org.name);
    if (room.kepwiseOrgId !== orgId || name) {
      await host.updateRoom(roomId, {
        ...(room.kepwiseOrgId !== orgId ? { kepwiseOrgId: orgId } : {}),
        ...(name ? { name } : {}),
      });
    }
    // Прежнее имя — в журнал: «Отвязать» вернёт его (U2, /qa 28.09).
    await logAction(admin, session, orgId, "kepgeo_room_link", roomLogReason(roomId, "", name ? room.name : null));
    const hasKey = hasKepgeoKey(await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS"));
    return { ok: true, info: hasKey ? "kgHostLinked" : "kgHostLinkedNoKey" };
  });
}

/**
 * Прежнее имя комнаты из журнала платформы: последняя привязка / подключение этой
 * комнаты к этой фирме, переименовавшие её (`roomLogReason`). Сбой чтения — null:
 * имя не вернём, но отвязка важнее имени и не падает.
 */
async function renamedFromLog(admin: Admin, orgId: string, roomId: number): Promise<string | null> {
  const { data, error } = await admin
    .from("platform_access_log")
    .select("reason")
    .eq("organization_id", orgId)
    .in("action", ["kepgeo_room_link", "kepgeo_enable", "kepgeo_replace"])
    .like("reason", `room ${roomId}%`)
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[kepgeo] renamed-from read:", error.message);
    return null;
  }
  return parseRenamedFrom((data as { reason?: string | null } | null)?.reason);
}

/** Ключ KEPgeo фирмы из её секрета — стереть (логин Reveal/Geotab не трогаем). */
async function dropOrgKepgeoKey(admin: Admin, orgId: string): Promise<boolean> {
  if (!hasKepgeoKey(await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS"))) return false;
  const { data, error } = await admin
    .from("organization_secrets")
    .delete()
    .eq("organization_id", orgId)
    .eq("name", "TELEMATICS_CREDENTIALS")
    .select("id");
  if (error) throw new Error(error.message);
  invalidateOrgSecretCache();
  return (data?.length ?? 0) > 0;
}

/**
 * «Отвязать» (/qa 26.09, U1): комната, привязанная не к той фирме, иначе
 * оставалась бы у неё навсегда — правильная фирма получала `kgHostOrgTaken`, а
 * «Подключить» у ошибочной выдало бы ей ключ `/v1` к чужим машинам.
 *
 * Порядок — сначала отнять доступ у фирмы, потом рвать связь: подключение
 * гасится, точки стираются, флаг снимается, ключ KEPgeo стирается из секрета
 * (всё — как «Отключить», плюс ключ); затем атрибут комнаты в KEPgeo
 * (`kepwiseOrgId: ""` — Telematic читает пустую строку как «связи нет»; `null`
 * он пропустил бы как «поле не меняли») и последним `kepgeo_room_id`. Упал
 * шаг посередине — связь в базе ещё видна, кнопка остаётся, повтор доделывает.
 *
 * Ключ в KEPgeo не отзываем: у комнаты может быть и ручной ключ пилота, а какой
 * из ключей получила ошибочная фирма, KEPgeo не говорит. Экран советует
 * привязать комнату к нужной фирме и «Ротировать ключ» — ротация отзывает все
 * старые ключи комнаты.
 */
export async function unlinkOrgRoom(orgId: string): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const org = await companyOrThrow(admin, orgId);
    const room = findOrgRoom(await host.listRooms(), orgId, org.kepgeo_room_id);
    if (!room && !org.kepgeo_room_id) return { ok: false, error: "kgHostNoRoom" };
    await disableLocally(admin, orgId);
    const keyDropped = await dropOrgKepgeoKey(admin, orgId);
    // Имя, которое комната носила до привязки к этой фирме (U2): привязка
    // переименовала её в имя фирмы, отвязка возвращает прежнее — если комнату с
    // тех пор не переименовали руками.
    const restoreName =
      room && room.kepwiseOrgId === orgId
        ? restoreNameOnUnlink(room, org.name, await renamedFromLog(admin, orgId, room.id))
        : null;
    if (room && room.kepwiseOrgId === orgId) {
      await host.updateRoom(room.id, { kepwiseOrgId: "", ...(restoreName ? { name: restoreName } : {}) });
    }
    if (org.kepgeo_room_id !== null) await saveRoomId(admin, orgId, null);
    await logAction(
      admin,
      session,
      orgId,
      "kepgeo_room_unlink",
      `room ${room?.id ?? org.kepgeo_room_id}${keyDropped ? ", key dropped" : ""}${restoreName ? ", name restored" : ""}`,
    );
    return { ok: true, info: restoreName ? "kgHostUnlinkedNameRestored" : "kgHostUnlinked" };
  });
}

/** «Ротировать ключ»: выпустить новый → записать → только потом отозвать старые. */
export async function rotateOrgKepgeoKey(orgId: string): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const org = await companyOrThrow(admin, orgId);
    // Чужая комната или расходящиеся связи — ключ не выпускаем (U1, /qa 26.09).
    let room = ownRoomOrThrow(await host.listRooms(), orgId, org.kepgeo_room_id);
    if (!room) return { ok: false, error: "kgHostNoRoom" };
    if (org.kepgeo_room_id !== room.id) await saveRoomId(admin, orgId, room.id);
    // Комната пилота без атрибута, найденная по записанному id, — дописываем связку, как «Подключить».
    if (!room.kepwiseOrgId) room = await host.updateRoom(room.id, { kepwiseOrgId: orgId });
    assertLinkedBothWays(room, orgId, room.id);
    const r = await rotateKey(host, { saveKey: (key) => saveOrgKey(admin, session, orgId, key) }, room);
    await logAction(admin, session, orgId, "kepgeo_rotate_key", `room ${room.id}, revoked ${r.revoked}${r.revokeFailed ? `, failed ${r.revokeFailed}` : ""}`);
    return { ok: true, info: r.revokeFailed ? "kgHostRotatedPartly" : "kgHostRotated" };
  });
}

/**
 * «Отключить» / «Включить» = флаг + `disable`/`enable` комнаты + пауза
 * подключения; при отключении точки стираются (как в `setOrgKepgeo`). Реле
 * отключение не опускает — экран говорит об этом в подтверждении.
 */
export async function setRoomEnabled(orgId: string, enabled: boolean): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const org = await companyOrThrow(admin, orgId);
    const rooms = await host.listRooms();
    // Включение — только своей комнаты (U1); выключение — любой найденной: оно
    // снижает вред и не должно упираться в расхождение связей.
    const room = enabled ? ownRoomOrThrow(rooms, orgId, org.kepgeo_room_id) : findOrgRoom(rooms, orgId, org.kepgeo_room_id);
    if (enabled) {
      if (!room) return { ok: false, error: "kgHostNoRoom" };
      if (!hasKepgeoKey(await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS"))) return { ok: false, error: "orgKepgeoNeedKey" };
      if (room.disabled) await host.enableRoom(room.id);
      await enableLocally(admin, orgId);
      await logAction(admin, session, orgId, "kepgeo_enable", `room ${room.id}`);
      return { ok: true, info: "kgHostConnected" };
    }
    // Сначала KEPgeo, потом база: если Telematic откажет, фирма остаётся в
    // прежнем состоянии целиком, а не «выключена у нас, включена там».
    if (room && !room.disabled) await host.disableRoom(room.id);
    await disableLocally(admin, orgId);
    await logAction(admin, session, orgId, "kepgeo_disable", room ? `room ${room.id}` : undefined);
    return { ok: true, info: "kgHostDisconnected" };
  });
}

/**
 * «Синхронизировать название»: имя комнаты в KEPgeo = имя фирмы (28.09).
 * Подключение и привязка делают это сами; кнопка — для комнат, подключённых
 * раньше, и после переименования фирмы. Только своя комната (U1): чужую или
 * расходящуюся связь не трогаем.
 */
export async function syncOrgRoomName(orgId: string): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const org = await companyOrThrow(admin, orgId);
    const room = ownRoomOrThrow(await host.listRooms(), orgId, org.kepgeo_room_id);
    if (!room) return { ok: false, error: "kgHostNoRoom" };
    const name = roomNamePatch(room, org.name);
    if (!name) return { ok: true, info: "kgHostNameSynced" };
    await host.updateRoom(room.id, { name });
    await logAction(admin, session, orgId, "kepgeo_room_rename", `room ${room.id}`);
    return { ok: true, info: "kgHostNameSynced" };
  });
}

/** Лимиты комнаты (трекеры, люди) — когда фирма упёрлась в `deviceLimit`. */
export async function setRoomLimits(orgId: string, input: { deviceLimit: number; userLimit: number }): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const org = await companyOrThrow(admin, orgId);
    if (!org.kepgeo_room_id) return { ok: false, error: "kgHostNoRoom" };
    await host.updateRoom(org.kepgeo_room_id, {
      deviceLimit: Math.max(1, Math.round(input.deviceLimit)),
      userLimit: Math.max(1, Math.round(input.userLimit)),
    });
    await logAction(admin, session, orgId, "kepgeo_room_limits", `devices ${input.deviceLimit}, users ${input.userLimit}`);
    return { ok: true };
  });
}

// ─── Трекеры (склад хоста) ──────────────────────────────────────────────────

const IMEI_RE = /^\d{15}$/;

function cleanPlate(raw: string): string {
  return raw.trim().replace(/\s+/g, " ").slice(0, 20);
}

export async function registerTracker(input: { imei: string; model?: string; name?: string }): Promise<KepgeoHostResult> {
  const imei = input.imei.replace(/\D/g, "");
  if (!IMEI_RE.test(imei)) return { ok: false, error: "kgHostImeiInvalid" };
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const d = await host.registerDevice({
      imei,
      model: (input.model ?? "FMC150").trim().slice(0, 40) || "FMC150",
      name: input.name?.trim().slice(0, 60) || null,
    });
    await logAction(admin, session, null, "kepgeo_tracker_register", `imei ${imei} → #${d.id}`);
    return { ok: true, info: "kgHostRegistered" };
  });
}

/** «Назначить фирме» и «Перенести в…» — одна ручка: правила § 2.5 считает Telematic. */
export async function assignTracker(deviceId: number, roomId: number, plate: string): Promise<KepgeoHostResult> {
  const cleaned = cleanPlate(plate);
  if (!cleaned) return { ok: false, error: "kgHostPlateRequired" };
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const d = await host.assignDevice(deviceId, { roomId, plate: cleaned });
    await logAction(admin, session, await orgByRoom(admin, roomId), "kepgeo_tracker_assign", `imei ${d.imei} → room ${roomId}, ${cleaned}`);
    return { ok: true, info: "kgHostAssigned" };
  });
}

/** «Забрать на склад»: госномер стирается, `veh_N` освобождается (реле должно быть опущено). */
export async function unassignTracker(deviceId: number): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const before = (await host.listDevices()).find((x) => x.id === deviceId) ?? null;
    const d = await host.unassignDevice(deviceId);
    await logAction(admin, session, await orgByRoom(admin, before?.roomId ?? null), "kepgeo_tracker_unassign", `imei ${d.imei}`);
    return { ok: true, info: "kgHostUnassigned" };
  });
}

export async function setTrackerPlate(deviceId: number, plate: string): Promise<KepgeoHostResult> {
  const cleaned = cleanPlate(plate);
  if (!cleaned) return { ok: false, error: "kgHostPlateRequired" };
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const d = await host.updateDevice(deviceId, { plate: cleaned });
    await logAction(admin, session, await orgByRoom(admin, d.roomId), "kepgeo_tracker_plate", `imei ${d.imei}: ${cleaned}`);
    return { ok: true };
  });
}

/** Опустить реле рукой хоста — фирма в read-only сама не может (спек § 8, решение 9). */
export async function unblockTracker(deviceId: number): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const d = (await host.listDevices()).find((x) => x.id === deviceId) ?? null;
    const r = await host.unblockDevice(deviceId);
    await logAction(admin, session, await orgByRoom(admin, d?.roomId ?? null), "kepgeo_tracker_unblock", `imei ${d?.imei ?? deviceId}: ${r.queued ? "queued" : "relay down"}`);
    return { ok: true, info: r.queued ? "kgHostUnblockQueued" : "kgHostUnblocked" };
  });
}

/** Удалить трекер — только со склада (Telematic откажет, если он у фирмы или реле поднято). */
export async function deleteTracker(deviceId: number): Promise<KepgeoHostResult> {
  // `await` здесь — для карты QA: гард `requirePlatform()` внутри `run`, и
  // разбор `qa:map` видит делегирование только по `await run(`.
  return await run(async ({ session, admin, host }) => {
    const d = (await host.listDevices()).find((x) => x.id === deviceId) ?? null;
    if (d?.roomId) return { ok: false, error: "kgHostNotInStock" };
    await host.deleteDevice(deviceId);
    await logAction(admin, session, null, "kepgeo_tracker_delete", `imei ${d?.imei ?? deviceId}`);
    return { ok: true, info: "kgHostDeleted" };
  });
}
