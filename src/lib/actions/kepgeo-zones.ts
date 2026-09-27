"use server";

// Зоны KEPgeo (спек 2026-09-26, § 4 «Зоны», этап 5): круги на карте фирмы.
// Зоны живут у провайдера (Traccar через Telematic), в нашей базе их нет — тут
// только гард, вызов `/v1/zones` и журнал команд.
//
// С 28.09 (решение владельца) зона действует для ВСЕХ машин компании: выбора
// машин нет, привязку «машина — зона» ставит сам Telematic (при создании
// зоны, при выдаче трекера фирме, и досылает при каждом списке зон). Действий
// «привязать/отвязать машину» здесь больше нет.
//
// Гард — `firmContext`: чтение списка с правом «KEPgeo» (просмотр), любая
// запись — «KEPgeo: изменять» + подписка пишет + активная организация —
// компания. Поле зрения — одно правило с событиями и отчётами
// (`scopePositions`, стыки 26.09): компания видит и привязывает машины всех
// своих организаций; депо зоны только смотрит (зона — общая на комнату
// компании, правка из депо меняла бы её всем депо).
//
// Журнал: каждая запись зоны — строка `kepgeo_command_log` с командой `zone`
// (`pending` до вызова, исход после, по id — триггер 183 пускает ровно этот
// переход). Отказ провайдера по правилу (409) — исход `refused`, как у
// трекеров и блокировки; `error` — только сбой. Зона — сущность фирмы, а не
// машины, поэтому `external_id` пустой; что именно сделали — в `message`.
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

/**
 * Список зон. В депо — только свои машины в `vehicleIds`: зона общая на
 * комнату компании, и чужие veh_N депо ни к чему. Экран машины зоны не
 * перечисляет (зона — для всех машин компании), но данные наружу — по полю
 * зрения.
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

/** 404 у провайдера на записи зоны — зоны уже нет (кто-то удалил из веба). */
function zoneError(e: unknown): ActionError {
  if (e instanceof KepgeoApiError && e.status === 404) return new ActionError("kgZoneGone");
  return toActionError(e);
}

/**
 * Запись зоны с журналом — тот же двухшаговый паттерн, что `logged()` у
 * карточки, но без машины: строка у активной организации, `external_id`
 * пустой. Не записался журнал — команда не уходит.
 */
async function loggedZone<T>(ctx: FirmContext, what: string, run: () => Promise<T>): Promise<T> {
  const admin = createAdminClient();
  const { data: entry, error: insertError } = await admin
    .from("kepgeo_command_log")
    .insert({
      organization_id: orgOf(ctx),
      vehicle_id: null,
      external_id: "",
      plate: "",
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
    throw zoneError(e);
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
  const zone = await loggedZone(ctx, `create ${v.value.name} r=${v.value.radiusM}`, async () => {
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
  await loggedZone(ctx, `update ${v.value.name} r=${v.value.radiusM}`, async () => {
    refuse(await ctx.call("PUT", `/v1/zones/${zid}`, v.value));
  });
}

export async function deleteZone(id: string): Promise<void> {
  const zid = zoneId(id);
  const ctx = await writeContext();
  await loggedZone(ctx, `delete ${id}`, async () => {
    refuse(await ctx.call("DELETE", `/v1/zones/${zid}`));
  });
}
