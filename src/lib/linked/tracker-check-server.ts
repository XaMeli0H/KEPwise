// Отказы трекера при передаче машины в связанную фирму (решение C, спек «Машина»).
//
// Зачем. Трекер не переезжает: он остаётся в KEPgeo фирмы А. Если на нём стоит
// график ночной блокировки, он будет запирать машину, которая уже у Б, а Б не
// сможет её открыть; живая ссылка клиенту продолжит показывать, где едет машина
// чужой теперь фирмы. Графики и ссылки живут во внешнем Telematic — база (237)
// их не видит, поэтому отказы считает приложение.
//
// Как читаем. Тем же путём, что и экран «Ночной график» (`getSchedule` в
// kepgeo-events.ts) и лист машины: подключение компании, ключ из секрета, вызов
// `/v1` (`createKepgeoCall`), разбор `parseScheduleResponse`; ссылки — читатель
// драйвера `listShares`. Сам гард `firmContext` НЕ зовём: он требует права на
// раздел KEPgeo, а передаёт машину человек с правом автопарка — ему не нужно
// видеть график, нужно лишь знать «можно ли». Наружу уходит только код отказа,
// никаких данных трекера. Вызывающий уже проверил, что машина — из активной
// организации, и у него право правки автопарка.
//
// Трекер машины — строка `vehicle_positions` с её `vehicle_id` (сшивка по
// госномеру, 179): именно её `external_id` (veh_N) знает Telematic. Старая
// `vehicle_telematics_map` для KEPgeo не годится — там у части парка ещё IMEI
// (см. шапку telematics/map.ts).
//
// Закрыто по умолчанию: не смогли спросить (точки не читаются, KEPgeo выключен
// при живой точке, Telematic молчит или отвечает ошибкой) — `tracker_check_failed`.
// Трекера нет — отказов трекера нет.
import "server-only";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { TransferBlocker } from "@/lib/linked/types";
import { createAdminClient } from "@/lib/supabase/admin";
import { createKepgeoCall, createKepgeoCommands } from "@/lib/telematics/kepgeo";
import { parseScheduleResponse } from "@/lib/telematics/kepgeo-events";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { parseCreds } from "@/lib/telematics/sync-server";
import type { TelematicsConfig } from "@/lib/telematics/types";

/** Чтение графика — короткий таймаут, как у экрана (`READ_TIMEOUT_MS` в kepgeo-events.ts). */
const READ_TIMEOUT_MS = 20_000;

/** Ссылка жива, пока срок не прошёл; срок, который не разобрать, — считаем живой. */
function shareIsLive(expiresAt: string, now: Date): boolean {
  const at = Date.parse(expiresAt);
  return !Number.isFinite(at) || at > now.getTime();
}

export async function trackerBlockers(
  session: Pick<OrgSessionContext, "userId" | "email" | "organization" | "company">,
  vehicleId: string,
  now: Date = new Date(),
): Promise<TransferBlocker[]> {
  const failed: TransferBlocker[] = ["tracker_check_failed"];
  try {
    const admin = createAdminClient();
    const { data: rows, error } = await admin
      .from("vehicle_positions")
      .select("external_id")
      .eq("vehicle_id", vehicleId);
    if (error) return failed;
    const externalIds = [...new Set(((rows ?? []) as { external_id: string }[]).map((r) => r.external_id).filter(Boolean))];
    if (externalIds.length === 0) return [];

    // Подключение — у компании (у депо — у головной), как в firmContext.
    const connOrgId = session.company?.id ?? session.organization.id;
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
    const commands = createKepgeoCommands(config, creds, actor);

    const out = new Set<TransferBlocker>();
    for (const ext of externalIds) {
      const { body } = await call("GET", `/v1/vehicles/${encodeURIComponent(ext)}/schedule`);
      const { schedule } = parseScheduleResponse(body);
      if (schedule?.enabled) out.add("tracker_lock_schedule");
      const shares = await commands.listShares(ext);
      if (shares.some((s) => shareIsLive(s.expiresAt, now))) out.add("tracker_live_link");
    }
    return (["tracker_lock_schedule", "tracker_live_link"] as const).filter((b) => out.has(b));
  } catch (e) {
    console.error("[company-transfers] tracker check failed:", e instanceof Error ? e.message : e);
    return failed;
  }
}
