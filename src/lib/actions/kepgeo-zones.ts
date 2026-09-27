"use server";

// Зоны KEPgeo (спек 2026-09-26, § 4 «Зоны», этап 5): круги на карте фирмы и
// привязка машин к ним. Зоны живут у провайдера (Traccar через Telematic), в
// нашей базе их нет — тут только гард, вызов `/v1/zones` и журнал команд.
//
// Гард — `firmContext`: чтение списка с правом «KEPgeo» (просмотр), любая
// запись — «KEPgeo: изменять» + подписка пишет + активная организация —
// компания. Поле зрения — одно правило с событиями и отчётами
// (`scopePositions`, стыки 26.09): компания видит и привязывает машины всех
// своих организаций; депо зоны только смотрит (зона — общая на комнату
// компании, правка из депо меняла бы её всем депо) и видит в них только свои
// машины.
//
// Журнал: каждая запись зоны — строка `kepgeo_command_log` с командой `zone`
// (`pending` до вызова, исход после, по id — триггер 183 пускает ровно этот
// переход). Отказ провайдера по правилу (409) — исход `refused`, как у
// трекеров и блокировки; `error` — только сбой. Зона — сущность фирмы, а не
// машины, поэтому `external_id` пустой, кроме привязки/отвязки, где это
// машина; что именно сделали — в `message`.
//
// Кэш страниц не сбрасываем (27.09): зоны — вкладка шторки /kepgeo, панель
// после каждой записи сама перечитывает список `listZones`, а сброс /kepgeo
// заставил бы сервер заново собрать всю карту ради одного круга.

import { ActionError } from "@/lib/actions/action-error";
import { finishCommandLog } from "@/lib/telematics/kepgeo-log";
import { createAdminClient } from "@/lib/supabase/admin";
import { KepgeoApiError } from "@/lib/telematics/kepgeo";
import { firmContext, isDepotScope, scopePositions, toActionError, type FirmContext } from "@/lib/telematics/kepgeo-guard";
import { parseZones, validateZoneInput, type KepgeoZone, type ZoneInput } from "@/lib/telematics/kepgeo-zones";
import { trimMessage } from "@/lib/telematics/sync-server";
import type { KepgeoCommandOutcome } from "@/types/database";

const READ_TIMEOUT_MS = 15_000;
const ZONE_ID_MAX = 64;

/** Отказ провайдера по правилу (409): журнал пишет `refused`, а не `error`. */
class ZoneRefused extends ActionError {}

type ScopeVehicle = { external_id: string; plate: string; vehicle_id: string | null };

/**
 * Список зон. В депо — только свои машины в привязках: зона общая на комнату
 * компании, и чужие veh_N депо ни к чему (чипа им всё равно не подписать).
 */
export async function listZones(): Promise<KepgeoZone[]> {
  const ctx = await firmContext("view", READ_TIMEOUT_MS);
  const orgId = orgOf(ctx);
  let zones: KepgeoZone[];
  try {
    zones = parseZones((await ctx.call("GET", "/v1/zones")).body);
  } catch (e) {
    throw toActionError(e);
  }
  if (!isDepotScope(orgId, ctx.connOrgId)) return zones;
  const own = new Set((await scopePositions(orgId, ctx.connOrgId)).map((p) => p.external_id));
  return zones.map((z) => ({ ...z, vehicleIds: z.vehicleIds.filter((id) => own.has(id)) }));
}

/** Активная организация — гард `firmContext` без неё не возвращается; типу это надо сказать. */
function orgOf(ctx: FirmContext): string {
  const id = ctx.session.organization?.id;
  if (!id) throw new ActionError("Unauthorized");
  return id;
}

/** Гард записи: право «изменять» + биллинг (`firmContext`), и только компания — депо зоны смотрит. */
async function writeContext(): Promise<FirmContext> {
  const ctx = await firmContext("edit", READ_TIMEOUT_MS);
  if (isDepotScope(orgOf(ctx), ctx.connOrgId)) throw new ActionError("kgZonesDepotReadOnly");
  return ctx;
}

function zoneId(raw: unknown): string {
  if (typeof raw !== "string" || !raw.trim() || raw.length > ZONE_ID_MAX) throw new ActionError("notFound");
  return encodeURIComponent(raw.trim());
}

/**
 * 404 у провайдера. У записи самой зоны — зоны уже нет (кто-то удалил из веба).
 * У привязки/отвязки 404 бывает двух видов с одной причиной `not-found`
 * (Telematic: `room_zone` — «зона не найдена», `door.own` — «машина не
 * найдена»), поэтому смотрим, жива ли зона: жива — дело в машине.
 */
async function zoneError(ctx: FirmContext, e: unknown, zone: string, withVehicle: boolean): Promise<ActionError> {
  if (e instanceof KepgeoApiError && e.status === 404) {
    if (!withVehicle) return new ActionError("kgZoneGone");
    try {
      const zones = parseZones((await ctx.call("GET", "/v1/zones")).body);
      return new ActionError(zones.some((z) => encodeURIComponent(z.id) === zone) ? "kgZoneVehicleUnknown" : "kgZoneGone");
    } catch {
      return new ActionError("kgZoneGone");
    }
  }
  return toActionError(e);
}

/** Машина в поле зрения по `veh_N` — для привязки и строки журнала. Компания — все свои организации. */
async function ownVehicle(ctx: FirmContext, externalId: unknown): Promise<ScopeVehicle> {
  if (typeof externalId !== "string" || !externalId || externalId.length > 64) throw new ActionError("notFound");
  const row = (await scopePositions(orgOf(ctx), ctx.connOrgId)).find((p) => p.external_id === externalId);
  if (!row) throw new ActionError("kgZoneVehicleUnknown");
  return { external_id: row.external_id, plate: row.plate, vehicle_id: row.vehicle_id };
}

/**
 * Запись зоны с журналом — тот же двухшаговый паттерн, что `logged()` у
 * карточки, но без машины: строка у активной организации, `external_id` —
 * машина только при привязке. Не записался журнал — команда не уходит.
 */
async function loggedZone<T>(
  ctx: FirmContext,
  what: string,
  zone: string,
  vehicle: ScopeVehicle | null,
  run: () => Promise<T>,
): Promise<T> {
  const admin = createAdminClient();
  const { data: entry, error: insertError } = await admin
    .from("kepgeo_command_log")
    .insert({
      organization_id: orgOf(ctx),
      vehicle_id: vehicle?.vehicle_id ?? null,
      external_id: vehicle?.external_id ?? "",
      plate: vehicle?.plate ?? "",
      command: "zone",
      actor_user_id: ctx.session.userId,
      actor_name: ctx.session.profile?.full_name || ctx.session.email,
    })
    .select("id")
    .single();
  if (insertError || !entry) throw new ActionError("kgErrLog");
  // Закрытие проверяет ошибку и число строк (T5): молча `pending` не остаётся.
  const finish = (outcome: KepgeoCommandOutcome, message: string) => finishCommandLog(admin, entry.id as string, outcome, message);
  try {
    const result = await run();
    await finish("ok", what);
    return result;
  } catch (e) {
    await finish(e instanceof ZoneRefused ? "refused" : "error", `${what}: ${trimMessage(e)}`);
    throw await zoneError(ctx, e, zone, vehicle !== null);
  }
}

/** Провайдер отвечает 409 `bad-zone` на радиус вне 50 м – 100 км; наш второй слой это уже отсёк, но на всякий случай — словами. */
function refuse(r: { status: number; body: Record<string, unknown> | null }): void {
  if (r.status === 409) throw new ZoneRefused(r.body?.reason === "bad-zone" ? "kgZoneBadRadius" : "kgErrProvider");
  if (r.status === 504) throw new ActionError("kgErrNoAnswer");
}

export async function createZone(input: ZoneInput): Promise<KepgeoZone> {
  const v = validateZoneInput(input);
  if (!v.ok) throw new ActionError(v.code);
  const ctx = await writeContext();
  const zone = await loggedZone(ctx, `create ${v.value.name} r=${v.value.radiusM}`, "", null, async () => {
    const r = await ctx.call("POST", "/v1/zones", v.value);
    refuse(r);
    const created = parseZones([r.body])[0];
    // Провайдер ответил 201 без тела — список подтянет её при следующем чтении.
    return created ?? { id: "", ...v.value, vehicleIds: [] };
  });
  return zone;
}

export async function updateZone(id: string, input: ZoneInput): Promise<void> {
  const v = validateZoneInput(input);
  if (!v.ok) throw new ActionError(v.code);
  const zid = zoneId(id);
  const ctx = await writeContext();
  await loggedZone(ctx, `update ${v.value.name} r=${v.value.radiusM}`, zid, null, async () => {
    refuse(await ctx.call("PUT", `/v1/zones/${zid}`, v.value));
  });
}

export async function deleteZone(id: string): Promise<void> {
  const zid = zoneId(id);
  const ctx = await writeContext();
  await loggedZone(ctx, `delete ${id}`, zid, null, async () => {
    refuse(await ctx.call("DELETE", `/v1/zones/${zid}`));
  });
}

export async function attachZoneVehicle(id: string, externalId: string): Promise<void> {
  const zid = zoneId(id);
  const ctx = await writeContext();
  const vehicle = await ownVehicle(ctx, externalId);
  await loggedZone(ctx, `attach ${id}`, zid, vehicle, async () => {
    refuse(await ctx.call("POST", `/v1/zones/${zid}/vehicles`, { vehicleId: vehicle.external_id }));
  });
}

export async function detachZoneVehicle(id: string, externalId: string): Promise<void> {
  const zid = zoneId(id);
  const ctx = await writeContext();
  const vehicle = await ownVehicle(ctx, externalId);
  await loggedZone(ctx, `detach ${id}`, zid, vehicle, async () => {
    refuse(await ctx.call("DELETE", `/v1/zones/${zid}/vehicles`, { vehicleId: vehicle.external_id }));
  });
}
