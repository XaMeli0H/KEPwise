// Синк точек для карты KEPgeo (спек 2026-09-25-kepgeo-map-design, «Синк»).
//
// Крон `/api/telematics/positions` раз в минуту — но синк фирмы по шагу
// (`positions-cadence.ts`): раз в 30 с, пока кто-то фирмы в KEPgeo (два
// прохода за вызов), и раз в 5 минут, пока никого; плюс кнопка «Обновить»:
// один `GET /v1/positions` на фирму → последняя точка каждой машины в
// `vehicle_positions`. Отдельно от синка пробегов (`sync-server.ts`): разная
// частота, падают независимо, и у каждого свой статус на подключении.
//
// Пишет сервисным ключом: у таблицы нет политик записи намеренно.
import { readOnlyOrgIds, type SubscriptionAccessRow } from "@/lib/billing/access";
import { todayIn } from "@/lib/i18n/datetime";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { createDriver } from "./driver";
import { canOdometerUpdates, type LastTelematicsPoint } from "./logic";
import { KEPGEO_TIMEOUT_MS, KepgeoApiError } from "./kepgeo";
import type { VehicleCan } from "./can";
import { assignVehicles } from "./map";
import { KEPGEO_PRESENCE_PATH, dueTargets, secondPassWait, viewerSince, type SweepCandidate } from "./positions-cadence";
import { parseCreds, trimMessage } from "./sync-server";
import type { TelematicsConfig, TelematicsPosition, TelematicsProviderId } from "./types";

export interface PositionsSyncResult {
  ok: boolean;
  /** Сколько точек записано. */
  written: number;
  message: string;
}

/** Не чаще — иначе кнопка «Обновить» у десяти диспетчеров стала бы DoS на KEPgeo. */
export const MANUAL_REFRESH_COOLDOWN_MS = 20_000;
/** Лимит функции крона (`maxDuration` роута `/api/telematics/positions`). */
export const SWEEP_FUNCTION_LIMIT_MS = 55_000;
/**
 * Запас на одну фирму: худший запрос к провайдеру (таймаут драйвера) плюс
 * запись в базу. Новую фирму крон начинает, только если она успеет целиком
 * ДО лимита функции, — иначе функцию убьют посреди синка, статус фирмы не
 * запишется, а в базе останется прежнее «ok» (аудит 27.09, L6).
 */
export const SWEEP_ORG_HEADROOM_MS = KEPGEO_TIMEOUT_MS + 5_000;

/** Успеет ли следующая фирма до лимита функции. Чистая — правило под тестом. */
export function canStartNextOrg(elapsedMs: number): boolean {
  return elapsedMs + SWEEP_ORG_HEADROOM_MS <= SWEEP_FUNCTION_LIMIT_MS;
}

/**
 * Порядок обхода со сдвигом по минуте: при повисшем провайдере бюджет
 * кончается на одних и тех же первых фирмах, и хвост списка без сдвига не
 * синкался бы никогда. Сдвиг `минута mod N` проводит каждую фирму в начало
 * списка раз в N минут. Сначала сортировка — порядок базы не гарантирован.
 */
export function rotateTargets(targets: string[], now: Date): string[] {
  if (targets.length < 2) return [...targets];
  const sorted = [...targets].sort();
  const shift = Math.floor(now.getTime() / 60_000) % sorted.length;
  return [...sorted.slice(shift), ...sorted.slice(0, shift)];
}

/**
 * Реле провайдер знает не в каждой точке (трекер не прислал io179 в этом
 * пакете). Раньше крон затирал известное «заблокирована» на «нет данных», и
 * лист машины прятал «Разблокировать» (аудит 27.09, M1). Теперь «не знаю» от
 * провайдера не стирает последнее известное состояние: берём его из прежней
 * строки вместе с пометкой графика. Чистая — правило под тестом.
 */
export function carryKnownRelay(
  rows: PositionRow[],
  prev: ReadonlyMap<string, { relay: boolean | null; blocked_by_schedule_at: string | null }>,
): PositionRow[] {
  return rows.map((r) => {
    if (r.relay !== null) return r;
    const old = prev.get(r.external_id);
    if (!old || old.relay == null) return r;
    return {
      ...r,
      relay: old.relay,
      blocked_by_schedule_at: old.relay ? (r.blocked_by_schedule_at ?? old.blocked_by_schedule_at) : r.blocked_by_schedule_at,
    };
  });
}

/** Радиус «то же место» у стоящей машины: дрожание GPS на стоянке — десятки метров. */
export const SAME_PLACE_M = 150;

/** Расстояние по поверхности Земли в метрах (гаверсинус). */
export function metersBetween(a: { lat: number; lon: number }, b: { lat: number; lon: number }): number {
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Прежняя точка машины — то, что нужно, чтобы не стереть момент остановки. */
export interface PrevPoint {
  lat: number;
  lon: number;
  course_deg: number | null;
  fixed_at: string | null;
  ignition: boolean | null;
  moving: boolean | null;
}

/** Стоит без мотора — то же правило, что у карты (`pointState`): не едет и зажигание не включено. */
const atRest = (p: { moving: boolean | null; ignition: boolean | null }) => p.moving !== true && p.ignition !== true;

/** Более позднее из двух времён ISO; null — если нет ни одного. */
function laterIso(a: string | null, b: string | null): string | null {
  if (!a) return b;
  if (!b) return a;
  return Date.parse(b) > Date.parse(a) ? b : a;
}

/**
 * Стоянка: часовая отметка трекера не стирает момент остановки (04.10).
 *
 * С конфига FMC150 v5 трекер на стоянке пишет раз в час — иначе через сутки он
 * закрывал связь и машину нельзя было заблокировать. Но карта говорит «стоит с
 * 14:20» по времени замера в строке, и без этого правила каждая отметка
 * сдвигала бы «стоит с» на последний час. Поэтому, если машина стояла и стоит
 * на том же месте (не дальше SAME_PLACE_M), в строке остаются прежние время,
 * координаты и курс, а свежими приходят реле, питание, топливо и
 * `last_update_at` — по нему видно, что трекер жив (признак «давно без
 * данных» на карте смотрит на него). Тронулась, завела мотор или её увезли
 * эвакуатором — строка пишется как пришла. Чистая — правило под тестом.
 */
export function keepStopMoment(rows: PositionRow[], prev: ReadonlyMap<string, PrevPoint>): PositionRow[] {
  return rows.map((r) => {
    const old = prev.get(r.external_id);
    if (!old?.fixed_at || !r.fixed_at) return r;
    if (!atRest(r) || !atRest(old)) return r;
    if (Date.parse(old.fixed_at) > Date.parse(r.fixed_at)) return r;
    if (metersBetween(old, r) > SAME_PLACE_M) return r;
    return {
      ...r,
      lat: old.lat,
      lon: old.lon,
      course_deg: old.course_deg ?? r.course_deg,
      fixed_at: old.fixed_at,
      last_update_at: laterIso(r.last_update_at, r.fixed_at),
    };
  });
}

/** Строка `vehicle_positions` к записи. */
export interface PositionRow {
  organization_id: string;
  external_id: string;
  plate: string;
  vehicle_id: string | null;
  lat: number;
  lon: number;
  course_deg: number | null;
  speed_kmh: number | null;
  ignition: boolean | null;
  moving: boolean | null;
  fixed_at: string | null;
  fetched_at: string;
  // Телеметрия (183): null = провайдер не знает, как ignition.
  relay: boolean | null;
  power_v: number | null;
  fuel_percent: number | null;
  charge_percent: number | null;
  charging: boolean | null;
  online: boolean | null;
  last_update_at: string | null;
  /** Только CAN: драйвер ничего, кроме odometerKm контракта, пробегом не считает. */
  odometer_km: number | null;
  blocked_by_schedule_at: string | null;
  /** Данные шины CAN (184); null — шина молчит. */
  can: VehicleCan | null;
}

/**
 * Чистая часть синка: точки провайдера → строки таблицы. Сшивка по номеру
 * (`assignVehicles`), организация строки — организация сшитой машины (её депо),
 * у несшитой — организация подключения. `undefined` провайдера становится
 * `null`: «не знаем» в базе должно быть отличимо от `false`.
 */
export function buildPositionRows(
  positions: TelematicsPosition[],
  vehicles: { id: string; plate_number: string; organization_id: string }[],
  connOrgId: string,
  fetchedAt: Date,
): PositionRow[] {
  const vehicleOrg = new Map(vehicles.map((v) => [v.id, v.organization_id]));
  const assigned = assignVehicles(
    positions.map((p) => ({ externalId: p.externalId, plate: p.plate, at: p.at })),
    vehicles,
  );
  return positions.map((p) => {
    const vehicleId = assigned.get(p.externalId) ?? null;
    return {
      organization_id: vehicleId ? (vehicleOrg.get(vehicleId) ?? connOrgId) : connOrgId,
      external_id: p.externalId,
      plate: p.plate,
      vehicle_id: vehicleId,
      lat: p.lat,
      lon: p.lon,
      course_deg: p.courseDeg ?? null,
      speed_kmh: p.speedKmh ?? null,
      ignition: p.ignition ?? null,
      moving: p.moving ?? null,
      fixed_at: p.at,
      fetched_at: fetchedAt.toISOString(),
      relay: p.relay ?? null,
      power_v: p.powerV ?? null,
      fuel_percent: p.fuelPercent ?? null,
      charge_percent: p.chargePercent ?? null,
      charging: p.charging ?? null,
      online: p.online ?? null,
      last_update_at: p.lastUpdate ?? null,
      // Целые километры: колонка integer, а CAN отдаёт дробные.
      odometer_km: p.odometerKm != null ? Math.round(p.odometerKm) : null,
      blocked_by_schedule_at: p.blockedByScheduleAt ?? null,
      // Ключ есть в каждой строке (объект или null): пакетный upsert PostgREST
      // строит один INSERT по объединению ключей, и строка без ключа получила
      // бы NULL не по нашему решению, а по соседке в пакете.
      can: p.can ?? null,
    };
  });
}

/** Машины провайдера по организациям строк — для чистки после переезда между депо. */
export function rowsByOrg(rows: { organization_id: string; external_id: string }[]): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const r of rows) out.set(r.organization_id, [...(out.get(r.organization_id) ?? []), r.external_id]);
  return out;
}

/** Список для фильтра PostgREST `not.in`: значения в кавычках, запятые внутри экранированы. */
export function inList(values: string[]): string {
  return `(${values.map((v) => `"${v.replace(/"/g, '\\"')}"`).join(",")})`;
}

/**
 * Стереть все точки компании (и её депо). Зовётся при смене ключа или
 * провайдера и при отключении платформой: точки принадлежат ключу, с которым
 * их получили, и с новым ключом могут оказаться чужой фирмой.
 */
export async function clearCompanyPositions(connOrgId: string): Promise<void> {
  const admin = createAdminClient();
  const { data: orgRows } = await admin.rpc("company_org_ids", { p_company: connOrgId });
  const orgIds = [...new Set([connOrgId, ...((orgRows ?? []) as string[])])];
  const { error } = await admin.from("vehicle_positions").delete().in("organization_id", orgIds).select("id");
  if (error) throw new Error(error.message);
}

/**
 * Включена ли фирма сейчас: подключение `enabled` и (для KEPgeo) флаг
 * платформы `kepgeo_enabled` (180). Читается заново — после долгого запроса к
 * провайдеру значение из начала синка могло устареть.
 */
async function stillEnabled(organizationId: string, provider: string): Promise<boolean> {
  const admin = createAdminClient();
  const [{ data: conn }, { data: org }] = await Promise.all([
    admin.from("telematics_connections").select("provider, enabled").eq("organization_id", organizationId).maybeSingle(),
    provider === "kepgeo"
      ? admin.from("organizations").select("kepgeo_enabled").eq("id", organizationId).maybeSingle()
      : Promise.resolve({ data: { kepgeo_enabled: true } }),
  ]);
  if (!conn || !conn.enabled || conn.provider !== provider) return false;
  return org?.kepgeo_enabled === true;
}

/**
 * Синк одной организации — той, где введён ключ (у компании). Точки сшиваются
 * с машинами ВСЕХ организаций компании (депо, 127), и строка получает
 * организацию своей машины: депо видит своё, а RLS не нужно ничего знать о
 * родстве. Несшитая точка остаётся у организации подключения.
 */
export async function syncOrgPositions(organizationId: string): Promise<PositionsSyncResult> {
  const admin = createAdminClient();
  const { data: conn } = await admin
    .from("telematics_connections")
    .select("provider, enabled, config")
    .eq("organization_id", organizationId)
    .maybeSingle();
  if (!conn || !conn.enabled || conn.provider !== "kepgeo") {
    return { ok: false, written: 0, message: "disabled" };
  }

  // Время успеха и время ошибки — РАЗНЫЕ колонки: ошибка не двигает
  // «обновлено», иначе при отозванном ключе экран каждую минуту говорил бы
  // «обновлено только что» (прогулка 25.09).
  const finish = async (result: PositionsSyncResult): Promise<PositionsSyncResult> => {
    const now = new Date().toISOString();
    await admin
      .from("telematics_connections")
      .update(
        result.ok
          ? { positions_synced_at: now, positions_status: "ok", positions_message: "" }
          : { positions_error_at: now, positions_status: "error", positions_message: result.message },
      )
      .eq("organization_id", organizationId);
    return result;
  };

  try {
    const driver = createDriver(
      conn.provider as TelematicsProviderId,
      (conn.config ?? {}) as TelematicsConfig,
      await parseCreds(organizationId),
    );
    if (!driver.getPositions) return finish({ ok: false, written: 0, message: "no positions" });

    const [positions, { data: orgRows }] = await Promise.all([
      driver.getPositions(),
      admin.rpc("company_org_ids", { p_company: organizationId }),
    ]);
    // company_org_ids(depot) = само депо: ключ, введённый в депо, сшивает только его парк.
    // PostgREST отдаёт setof uuid массивом строк (проверено запросом 25.09).
    const orgIds = [...new Set([organizationId, ...((orgRows ?? []) as string[])])];
    const { data: vehicles } = await admin
      .from("vehicles")
      .select("id, plate_number, organization_id")
      .in("organization_id", orgIds)
      .eq("is_archived", false);
    const fresh = buildPositionRows(
      positions,
      (vehicles ?? []).map((v) => ({ id: v.id as string, plate_number: v.plate_number as string, organization_id: v.organization_id as string })),
      organizationId,
      new Date(),
    );
    // Прежние строки этих машин (одна на машину — не больше машин в ответе):
    // последнее известное реле, когда провайдер о нём молчит, и момент
    // остановки, который не должна стирать часовая отметка стоящей машины.
    const prevRelay = new Map<string, { relay: boolean | null; blocked_by_schedule_at: string | null }>();
    const prevPoint = new Map<string, PrevPoint>();
    if (fresh.length > 0) {
      const { data: prevRows, error: prevError } = await admin
        .from("vehicle_positions")
        .select("external_id, relay, blocked_by_schedule_at, lat, lon, course_deg, fixed_at, ignition, moving")
        .in("organization_id", orgIds)
        .in("external_id", fresh.map((r) => r.external_id));
      if (prevError) throw new Error(prevError.message);
      for (const r of prevRows ?? []) {
        const id = r.external_id as string;
        if (r.relay != null) {
          prevRelay.set(id, {
            relay: r.relay as boolean,
            blocked_by_schedule_at: (r.blocked_by_schedule_at as string | null) ?? null,
          });
        }
        prevPoint.set(id, {
          lat: r.lat as number,
          lon: r.lon as number,
          course_deg: (r.course_deg as number | null) ?? null,
          fixed_at: (r.fixed_at as string | null) ?? null,
          ignition: (r.ignition as boolean | null) ?? null,
          moving: (r.moving as boolean | null) ?? null,
        });
      }
    }
    const rows = keepStopMoment(carryKnownRelay(fresh, prevRelay), prevPoint);

    // Запись — тремя идемпотентными шагами, чтобы наложение крона и кнопки
    // (окно в один round-trip) не роняло ни одну сторону дублем ключа:
    //  1) upsert строк по (организация, машина провайдера);
    //  2) машина, переехавшая в другое депо, теряет строку в старом;
    //  3) машины, которых у провайдера больше нет, теряют строку вовсе — так
    //     уходят снятые трекеры и, главное, точки ЧУЖОЙ фирмы после ошибочно
    //     вставленного ключа (прогон 25.09: они оставались навсегда).
    // Пустой успешный ответ честно очищает всё: «KEPgeo не отдал ни одной».
    if (rows.length > 0) {
      const { data: written, error } = await admin
        .from("vehicle_positions")
        .upsert(rows, { onConflict: "organization_id,external_id" })
        .select("id");
      if (error) throw new Error(error.message);
      if ((written?.length ?? 0) < rows.length) {
        throw new Error(`positions written ${written?.length ?? 0}/${rows.length}`);
      }
      for (const [orgId, ids] of rowsByOrg(rows)) {
        const others = orgIds.filter((o) => o !== orgId);
        if (others.length === 0) continue;
        const { error: moveError } = await admin
          .from("vehicle_positions")
          .delete()
          .in("organization_id", others)
          .in("external_id", ids)
          .select("id");
        if (moveError) throw new Error(moveError.message);
      }
    }
    const gone = admin.from("vehicle_positions").delete().in("organization_id", orgIds);
    const { error: goneError } = await (rows.length > 0
      ? gone.not("external_id", "in", inList(rows.map((r) => r.external_id)))
      : gone
    ).select("id");
    if (goneError) throw new Error(goneError.message);

    // Гонка с отключением: пока шёл запрос к провайдеру, платформа могла
    // нажать «Отвязать» или «Отключить» — они гасят подключение и стирают
    // точки, а наш upsert после этого вернул бы их обратно (и крон их больше
    // не тронет). Поэтому после записи перечитываем оба флага и при
    // выключенной фирме стираем записанное сами.
    if (!(await stillEnabled(organizationId, conn.provider as string))) {
      await clearCompanyPositions(organizationId);
      return { ok: false, written: 0, message: "disabled" };
    }
    // Пробег со щитка — в журнал машины. Сбой здесь не красит карту: точки уже
    // записаны, а пробег догонит следующий синк; причина — в лог.
    try {
      await writeCanOdometers(organizationId, rows);
    } catch (e) {
      console.error(`[telematics/positions] org ${organizationId}: odometer write failed: ${trimMessage(e)}`);
    }
    return finish({ ok: true, written: rows.length, message: "" });
  } catch (e) {
    // Отказ ключа или комнаты — в лог отдельной строкой: статус фирмы его
    // покажет, но владелец платформы ищет такие случаи по логам (L6).
    if (e instanceof KepgeoApiError && (e.status === 401 || e.status === 403)) {
      console.error(`[telematics/positions] org ${organizationId}: auth refused ${e.status}${e.reason ? ` (${e.reason})` : ""}`);
    }
    return finish({ ok: false, written: 0, message: trimMessage(e) });
  }
}

/** Сколько дней журнала смотреть назад, ища прошлую точку телематики машины. */
const LAST_POINT_LOOKBACK_DAYS = 14;

/**
 * Щиток CAN из точек карты → журнал пробега (фикс 29.09, правила —
 * `canOdometerUpdates`). Счётчик машины поднимает триггер 157 по вставке.
 */
async function writeCanOdometers(organizationId: string, rows: PositionRow[]): Promise<void> {
  const readings = rows
    .filter((r) => r.vehicle_id && r.odometer_km != null)
    .map((r) => ({ vehicleId: r.vehicle_id as string, odometerKm: r.odometer_km as number, orgId: r.organization_id }));
  if (readings.length === 0) return;
  const admin = createAdminClient();
  const vehicleIds = [...new Set(readings.map((r) => r.vehicleId))];
  const since = new Date(Date.now() - LAST_POINT_LOOKBACK_DAYS * 86_400_000).toISOString();
  const [{ data: org }, { data: vehicles, error: vErr }, points] = await Promise.all([
    admin.from("organizations").select("timezone").eq("id", organizationId).maybeSingle(),
    admin.from("vehicles").select("id, current_odometer").in("id", vehicleIds).eq("is_archived", false),
    readAll<{ vehicle_id: string; odometer: number; recorded_at: string }>((from, to) =>
      admin
        .from("vehicle_odometer_entries")
        .select("vehicle_id, odometer, recorded_at")
        .in("vehicle_id", vehicleIds)
        .eq("source", "telematics")
        .gte("recorded_at", since)
        .order("recorded_at", { ascending: false })
        .order("id", { ascending: true })
        .range(from, to),
    ),
  ]);
  if (vErr) throw new Error(vErr.message);
  if (points.error) throw new Error(points.error.message);
  const tz = (org?.timezone as string | null) ?? null;
  const now = new Date();
  const current = new Map((vehicles ?? []).map((v) => [v.id as string, Number(v.current_odometer) || 0]));
  const last = new Map<string, LastTelematicsPoint>();
  for (const p of points.data) {
    if (last.has(p.vehicle_id)) continue; // по убыванию: первая — последняя
    last.set(p.vehicle_id, { odometer: p.odometer, recordedAt: p.recorded_at, day: todayIn(tz, new Date(p.recorded_at)) });
  }
  const updates = canOdometerUpdates(readings, current, last, todayIn(tz, now), now.getTime());
  if (updates.length === 0) return;
  const orgOf = new Map(readings.map((r) => [r.vehicleId, r.orgId]));
  const { data: written, error } = await admin
    .from("vehicle_odometer_entries")
    .insert(
      updates.map((u) => ({
        organization_id: orgOf.get(u.vehicleId) ?? organizationId,
        vehicle_id: u.vehicleId,
        odometer: u.odometer,
        recorded_by: null,
        source: "telematics",
        comment: "CAN",
      })),
    )
    .select("id");
  if (error) throw new Error(error.message);
  if ((written?.length ?? 0) < updates.length) {
    throw new Error(`odometer points written ${written?.length ?? 0}/${updates.length}`);
  }
}

/**
 * Кого обходить: подключения KEPgeo у фирм с флагом платформы (180), минус
 * фирмы в read_only и их депо. Чистая функция — правило проверяется тестом,
 * а не прогоном крона.
 */
export function sweepTargets(
  connections: { organization_id: string }[],
  kepgeoEnabled: ReadonlySet<string>,
  readOnly: ReadonlySet<string>,
): string[] {
  return connections
    .map((c) => c.organization_id)
    .filter((id) => kepgeoEnabled.has(id) && !readOnly.has(id));
}

export type PositionsSweepResult = {
  orgs: number;
  written: number;
  errors: number;
  skipped: number;
  /** Фирмы, где кто-то сейчас в KEPgeo (шаг 30 с). */
  live: number;
  /** Сколько синков сделано в этом вызове (оба прохода). */
  synced: number;
};

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export async function runPositionsSweep(): Promise<PositionsSweepResult> {
  const admin = createAdminClient();
  const [{ data: connections }, { data: enabledOrgs }, { data: subs }] = await Promise.all([
    admin
      .from("telematics_connections")
      .select("organization_id, positions_synced_at, positions_error_at")
      .eq("enabled", true)
      .eq("provider", "kepgeo"),
    // Флаг платформы (180): подключение без него — выключенная фирма, не тянем.
    admin.from("organizations").select("id").eq("kepgeo_enabled", true),
    // Биллинг-гейт: фирмы в read_only (и их депо) не тянем. Уровень — тем же
    // правилом, что у приложения (`readOnlyOrgIds`: статус И даты), не колонкой.
    admin.from("subscriptions").select("organization_id, status, trial_ends_at, current_period_end, read_only_since"),
  ]);
  const enabled = new Set((enabledOrgs ?? []).map((o) => o.id as string));
  const readOnly = readOnlyOrgIds((subs ?? []) as SubscriptionAccessRow[], new Date());
  if (readOnly.size) {
    const { data: depots } = await admin.from("organizations").select("id").in("parent_id", [...readOnly]);
    for (const d of depots ?? []) readOnly.add(d.id as string);
  }
  type ConnRow = { organization_id: string; positions_synced_at: string | null; positions_error_at: string | null };
  const rows = (connections ?? []) as ConnRow[];
  const targets = sweepTargets(rows, enabled, readOnly);
  const candidates = (list: ConnRow[]): SweepCandidate[] =>
    list
      .filter((r) => targets.includes(r.organization_id))
      .map((r) => ({ organizationId: r.organization_id, syncedAt: r.positions_synced_at, errorAt: r.positions_error_at }));

  let written = 0;
  let errors = 0;
  let skipped = 0;
  let synced = 0;
  // Проверка ПЕРЕД каждой фирмой, с запасом на её худший запрос: одна
  // повисшая фирма не должна оставить остальные без синка, а начатая —
  // оборваться лимитом функции без записи статуса. Пропущенные этой минутой
  // фирмы из-за сдвига порядка пойдут первыми в следующие.
  const started = Date.now();
  const pass = async (orgIds: string[]) => {
    for (const orgId of rotateTargets(orgIds, new Date())) {
      if (!canStartNextOrg(Date.now() - started)) {
        skipped += 1;
        continue;
      }
      const result = await syncOrgPositions(orgId);
      synced += 1;
      if (result.ok) written += result.written;
      else if (result.message !== "disabled") errors += 1;
    }
  };

  // Проход 1 — начало минуты: фирмы со зрителем (шаг 30 с) и те, кого никто
  // не смотрит, но 5 минут уже прошли.
  const first = dueTargets(candidates(rows), await kepgeoViewers(targets, Date.now()), Date.now());
  await pass(first.due);

  // Проход 2 — через 30 с от начала, только по фирмам со зрителем. Зрители и
  // время последнего синка читаются заново: человек мог открыть KEPgeo за эти
  // полминуты, а кнопка «Обновить» — только что обновить точки.
  let live = first.live.length;
  // Спать полминуты есть смысл, только если кто-то в KEPgeo есть или только
  // что появился; иначе вызов кончается сразу (шаг 5 минут).
  const anyone = first.live.length > 0 || (targets.length > 0 && (await kepgeoViewers(targets, Date.now())).size > 0);
  if (anyone) {
    await sleep(secondPassWait(Date.now() - started));
    const viewersNow = await kepgeoViewers(targets, Date.now());
    if (viewersNow.size) {
      const { data: fresh } = await admin
        .from("telematics_connections")
        .select("organization_id, positions_synced_at, positions_error_at")
        .in("organization_id", [...viewersNow]);
      const second = dueTargets(candidates((fresh ?? []) as ConnRow[]), viewersNow, Date.now());
      live = Math.max(live, second.live.length);
      await pass(second.due.filter((id) => viewersNow.has(id)));
    }
  }
  if (skipped > 0) console.error(`[telematics/positions] budget: ${skipped} syncs of ${targets.length} firms skipped this minute`);
  return { orgs: targets.length, written, errors, skipped, live, synced };
}

/**
 * Фирмы, где кто-то сейчас в KEPgeo: строка `presence` моложе окна с путём
 * `/kepgeo…`. Отметку освежает экран KEPgeo (`/api/kepgeo/live`) раз в 30 с,
 * пока вкладка видима. Строка на человека, поэтому выборка мала; `limit` —
 * от тихого потолка PostgREST. Не прочиталось — считаем, что зрителей нет:
 * фирмы уйдут на шаг 5 минут, а не встанут.
 */
export async function kepgeoViewers(companyIds: string[], now: number): Promise<Set<string>> {
  if (!companyIds.length) return new Set();
  const { data, error } = await createAdminClient()
    .from("presence")
    .select("company_id")
    .in("company_id", companyIds)
    .gte("last_seen_at", viewerSince(now))
    .like("path", `${KEPGEO_PRESENCE_PATH}%`)
    .limit(1000);
  if (error) {
    console.error("[telematics/positions] viewers read failed:", error.message);
    return new Set();
  }
  return new Set((data ?? []).map((r) => r.company_id as string));
}
