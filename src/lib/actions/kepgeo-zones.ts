"use server";

// Зоны KEPgeo (спек 2026-09-26, § 4 «Зоны», этап 5): круги на карте фирмы.
// Зоны живут у провайдера (Traccar через Telematic), в нашей базе их нет — тут
// гард, вызов `/v1/zones` и журнал команд. Исключение — тип места (дом, депо,
// мастерская…): провайдер его не знает и знать не должен, он живёт в нашей
// таблице `kepgeo_zone_kinds` (277). Читается и пишется сервисным ключом ПОСЛЕ
// гарда (депо не член компании, политик записи нет) и всегда с явным
// `organization_id = connOrgId` — сервисный ключ RLS обходит. Тип провайдеру не
// уходит (`providerBody`). Смена только типа — не команда провайдеру и не строка
// журнала (спек 2026-10-27, § 3.6): в журнал идёт то, что случилось с зоной у
// провайдера. Запись типа после зоны может не удаться — тогда `kindSaved:false`,
// а зона не откатывается: тип можно поставить повторно правкой.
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
import { parseZones, validateZoneInput, zoneGeometryChanged, type KepgeoZone, type KepgeoZoneKind, type ZoneInput, zoneKindFrom } from "@/lib/telematics/kepgeo-zones";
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
  const kinds = await readZoneKinds(ctx.connOrgId, zones.map((z) => z.id));
  const withKinds = zones.map((z) => ({ ...z, kind: kinds.get(z.id) ?? null }));
  if (!isDepotScope(orgId, ctx.connOrgId)) return withKinds;
  const own = new Set((await scopePositions(orgId, ctx.connOrgId)).map((p) => p.external_id));
  return withKinds.map((z) => ({ ...z, vehicleIds: z.vehicleIds.filter((id) => own.has(id)) }));
}

/** Типы зон компании по id; нет строки — нет записи в карте. Сбой чтения — пусто (зоны важнее типа), в лог. */
async function readZoneKinds(connOrgId: string, zoneIds: string[]): Promise<Map<string, KepgeoZoneKind>> {
  const out = new Map<string, KepgeoZoneKind>();
  if (zoneIds.length === 0) return out;
  const { data, error } = await createAdminClient()
    .from("kepgeo_zone_kinds")
    .select("zone_id, kind")
    .eq("organization_id", connOrgId)
    .in("zone_id", zoneIds);
  if (error) {
    console.error("[kepgeo zones] read kinds failed", error.message);
    return out;
  }
  for (const row of (data ?? []) as { zone_id: string; kind: string }[]) {
    const kind = zoneKindFrom(row.kind);
    if (kind) out.set(row.zone_id, kind);
  }
  return out;
}

/** Записать тип зоны (upsert). `false` при ошибке — зона у провайдера уже сохранена, откатывать нечего. */
async function writeZoneKind(connOrgId: string, zoneId: string, kind: KepgeoZoneKind): Promise<boolean> {
  const { error } = await createAdminClient()
    .from("kepgeo_zone_kinds")
    .upsert({ organization_id: connOrgId, zone_id: zoneId, kind }, { onConflict: "organization_id,zone_id" });
  if (error) {
    console.error("[kepgeo zones] write kind failed", zoneId, error.message);
    return false;
  }
  return true;
}

/** Тело для провайдера — без типа: Telematic знает только имя, центр и радиус. */
function providerBody(v: ZoneInput): Omit<ZoneInput, "kind"> {
  const { kind: _kind, ...rest } = v;
  void _kind;
  return rest;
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

export async function createZone(input: ZoneInput): Promise<{ zone: KepgeoZone; kindSaved: boolean }> {
  const v = validateZoneInput(input);
  if (!v.ok) throw new ActionError(v.code);
  const ctx = await writeContext();
  const created = await loggedZone(ctx, `create ${v.value.name} r=${v.value.radiusM} kind=${v.value.kind}`, async () => {
    const r = await ctx.call("POST", "/v1/zones", providerBody(v.value));
    refuse(r);
    // Контракт Telematic: 201 с телом. Без тела (не должно быть) — зоны с id нет, тип не к чему привязать.
    return parseZones([r.body])[0];
  });
  if (!created) return { zone: { ...providerBody(v.value), id: "", vehicleIds: [], kind: null }, kindSaved: false };
  const kindSaved = await writeZoneKind(ctx.connOrgId, created.id, v.value.kind);
  return { zone: { ...created, kind: kindSaved ? v.value.kind : null }, kindSaved };
}

export async function updateZone(
  id: string,
  input: ZoneInput,
  prev: Pick<KepgeoZone, "name" | "lat" | "lon" | "radiusM">,
): Promise<{ kindSaved: boolean }> {
  const v = validateZoneInput(input);
  if (!v.ok) throw new ActionError(v.code);
  const zid = zoneId(id);
  const ctx = await writeContext();
  // Менялся только тип — провайдеру и журналу нечего сообщать (§ 3.6).
  if (zoneGeometryChanged(prev, v.value)) {
    await loggedZone(ctx, `update ${v.value.name} r=${v.value.radiusM} kind=${v.value.kind}`, async () => {
      refuse(await ctx.call("PUT", `/v1/zones/${zid}`, providerBody(v.value)));
    });
  }
  return { kindSaved: await writeZoneKind(ctx.connOrgId, id.trim(), v.value.kind) };
}

export async function deleteZone(id: string): Promise<void> {
  const zid = zoneId(id);
  const ctx = await writeContext();
  await loggedZone(ctx, `delete ${id}`, async () => {
    refuse(await ctx.call("DELETE", `/v1/zones/${zid}`));
  });
  // Зона у провайдера стёрта; строка типа без зоны — мусор. Сбой не роняет удаление.
  const { error } = await createAdminClient()
    .from("kepgeo_zone_kinds")
    .delete()
    .eq("organization_id", ctx.connOrgId)
    .eq("zone_id", id.trim())
    .select("zone_id");
  if (error) console.error("[kepgeo zones] delete kind failed", id, error.message);
}
