// Отказы трекера при передаче машины в связанную фирму (решение C, спек «Машина»).
//
// Зачем. Трекер не переезжает: он остаётся в KEPgeo фирмы А. Если на нём стоит
// график ночной блокировки, он будет запирать машину, которая уже у Б, а Б не
// сможет её открыть; живая ссылка клиенту продолжит показывать, где едет машина
// чужой теперь фирмы. Графики и ссылки живут во внешнем Telematic — база (237)
// их не видит, поэтому отказы считает приложение.
//
// Как читаем. Тем же путём, что и вкладка «Блокировки» (`listSchedules` в
// kepgeo-events.ts) и лист машины: подключение компании, ключ из секрета, вызов
// `/v1` (`createKepgeoCall`, 20 с); график — проверкой `validateSchedule`, ссылки —
// `GET /v1/vehicles/<id>/shares`, как читатель драйвера `listShares`, но строже:
// не-2xx (вызов НЕ бросает на 409/504) и тело не по контракту — сбой, а не «пусто».
// Сам гард `firmContext` НЕ зовём: он требует права на раздел KEPgeo, а передаёт
// машину человек с правом автопарка — ему не нужно видеть график, нужно лишь знать «можно ли». Наружу уходит только код отказа,
// никаких данных трекера. Вызывающий уже проверил, что машина — из активной
// организации, и у него право правки автопарка.
//
// Трекер машины — строка `vehicle_positions` с её `vehicle_id` в любой организации
// фирмы машины (сшивка по госномеру, 179; после переезда строка до синка лежит под
// прежней локацией): именно её `external_id` (veh_N) знает Telematic. Старая
// `vehicle_telematics_map` для KEPgeo не годится — там у части парка ещё IMEI
// (см. шапку telematics/map.ts).
//
// Закрыто по умолчанию: не смогли спросить (точки не читаются, KEPgeo выключен
// при живой точке, Telematic молчит или отвечает ошибкой) — `tracker_check_failed`.
// Трекера нет — отказов трекера нет.
import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { TransferBlocker } from "@/lib/linked/types";
import { companyOrgIdsServer } from "@/lib/linked/company-orgs-server";
import { createAdminClient } from "@/lib/supabase/admin";
import { createKepgeoCall } from "@/lib/telematics/kepgeo";
import { validateSchedule } from "@/lib/telematics/kepgeo-events";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { parseCreds } from "@/lib/telematics/sync-server";
import type { TelematicsConfig } from "@/lib/telematics/types";

/** Чтение графика — короткий таймаут, как у экрана (`READ_TIMEOUT_MS` в kepgeo-events.ts). */
const READ_TIMEOUT_MS = 20_000;

/** Ссылка жива, пока срок не прошёл; срок, который не разобрать, — считаем живой. */
function shareIsLive(share: unknown, now: Date): boolean {
  const expiresAt = share && typeof share === "object" ? (share as Record<string, unknown>).expiresAt : undefined;
  const at = typeof expiresAt === "string" ? Date.parse(expiresAt) : NaN;
  return !Number.isFinite(at) || at > now.getTime();
}

/** Сбой проверки — не «ничего нет»: бросаем, внешний catch даст `tracker_check_failed`. */
class TrackerUnreadable extends Error {}

/**
 * Ответ `/v1` обязан быть 2xx. `createKepgeoCall` НЕ бросает на 409/504 (у команд это
 * исход, а не сбой) — для чтения графика и ссылок это «не знаем», а не «пусто».
 */
function okBody(r: { status: number; body: Record<string, unknown> | null }, what: string): Record<string, unknown> {
  if (r.status < 200 || r.status >= 300) throw new TrackerUnreadable(`${what}: HTTP ${r.status}`);
  if (!r.body || typeof r.body !== "object" || Array.isArray(r.body)) throw new TrackerUnreadable(`${what}: no body`);
  return r.body;
}

/**
 * Стоит ли график. Контракт `/v1` (спек KEPgeo 26.09): `{schedule, running}`.
 * `schedule: null` — графика нет; объект, который не разобрать, или ответ без ключа
 * `schedule` — НЕ «графика нет», а сбой. `parseScheduleResponse` экрана здесь не
 * годится: он негодный график считает отсутствующим.
 */
function scheduleActive(body: Record<string, unknown>): boolean {
  if (!("schedule" in body)) throw new TrackerUnreadable("schedule: key missing");
  const s = body.schedule;
  if (s === null) return false;
  if (typeof s !== "object" || Array.isArray(s) || !validateSchedule(s).ok) throw new TrackerUnreadable("schedule: unparsable");
  return (s as Record<string, unknown>).enabled !== false;
}

/** Ссылки: массив или `{shares: [...]}` — иначе пустоте не верим. */
function sharesOf(body: unknown): unknown[] {
  if (Array.isArray(body)) return body;
  const list = body && typeof body === "object" ? (body as Record<string, unknown>).shares : undefined;
  if (Array.isArray(list)) return list;
  throw new TrackerUnreadable("shares: not a list");
}

export async function trackerBlockers(
  session: Pick<OrgSessionContext, "userId" | "email" | "organization" | "company">,
  vehicleId: string,
  now: Date = new Date(),
): Promise<TransferBlocker[]> {
  const failed: TransferBlocker[] = ["tracker_check_failed"];
  try {
    const admin = createAdminClient();
    // Подключение — у компании (у депо — у головной), как в firmContext.
    const connOrgId = session.company?.id ?? session.organization.id;
    // Точку ищем во ВСЕХ организациях фирмы: после переезда по локациям строка
    // точки остаётся под прежней локацией до следующего синка (positions-sync.ts),
    // и поиск только в активной организации пропустил бы проверку Telematic.
    // Не прочитали список организаций — бросаем, catch ниже закроется отказом.
    const orgIds = await companyOrgIdsServer(connOrgId);
    const { data: rows, error } = await admin
      .from("vehicle_positions")
      .select("external_id")
      .in("organization_id", orgIds)
      .eq("vehicle_id", vehicleId);
    if (error) return failed;
    const externalIds = [...new Set(((rows ?? []) as { external_id: string }[]).map((r) => r.external_id).filter(Boolean))];
    if (externalIds.length === 0) return [];

    if (!(await kepgeoEnabledFor(connOrgId))) return failed;
    const { data: conn } = await admin
      .from("telematics_connections")
      .select("provider, enabled, config")
      .eq("organization_id", connOrgId)
      .maybeSingle();
    if (!conn || !conn.enabled || conn.provider !== "kepgeo") return failed;
    const config = (conn.config ?? {}) as TelematicsConfig;
    const creds = await parseCreds(connOrgId);
    const actor = { userId: session.userId, email: session.email };
    const call = createKepgeoCall(config, creds, actor, READ_TIMEOUT_MS);

    const out = new Set<TransferBlocker>();
    for (const ext of externalIds) {
      const id = encodeURIComponent(ext);
      if (scheduleActive(okBody(await call("GET", `/v1/vehicles/${id}/schedule`), "schedule"))) out.add("tracker_lock_schedule");
      // Ссылки — тем же вызовом, что читатель драйвера (`listShares`), но строго:
      // драйвер любой непонятный ответ превращает в пустой список.
      const r = await call("GET", `/v1/vehicles/${id}/shares`);
      if (r.status < 200 || r.status >= 300) throw new TrackerUnreadable(`shares: HTTP ${r.status}`);
      if (sharesOf(r.body).some((sh) => shareIsLive(sh, now))) out.add("tracker_live_link");
    }
    return (["tracker_lock_schedule", "tracker_live_link"] as const).filter((b) => out.has(b));
  } catch (e) {
    console.error("[company-transfers] tracker check failed:", e instanceof Error ? e.message : e);
    return failed;
  }
}
