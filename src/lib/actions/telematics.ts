"use server";

// Настройки телематики (админ организации): подключение провайдера, проверка
// связи, маппинг машин, ручной синк. Секреты пишутся в organization_secrets
// через service-role (таблица без RLS-политик), всё остальное — обычный клиент
// под RLS. Ошибки наружу — только i18n-ключи; исключение: testTelematics
// отдаёт сообщение провайдера, это отладка админом СВОЕЙ интеграции.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { explainDbError } from "./explain-error";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { assertCanWrite, canEditModule, getSessionContext } from "@/lib/auth/session";
import { getOrgSecret, invalidateOrgSecretCache } from "@/lib/platform/secrets";
import { createDriver } from "@/lib/telematics/driver";
import { syncOrgTelematics } from "@/lib/telematics/sync-server";
import { validGeotabServer, validKepgeoBaseUrl, validRevealBaseUrl } from "@/lib/telematics/hosts";
import type {
  TelematicsConfig,
  TelematicsCredentials,
  TelematicsProviderId,
  TelematicsVehicle,
} from "@/lib/telematics/types";

const MANUAL_SYNC_COOLDOWN_MS = 10 * 60_000;

// Что можно выбрать в настройках: «нет» (пробеги вручную) или живой провайдер.
// Стаб-драйвер существует только для юнит-тестов и снаружи недоступен.
const SETTABLE_PROVIDERS = ["none", "reveal", "geotab", "kepgeo"] as const;
const LIVE_PROVIDERS = new Set(["reveal", "geotab", "kepgeo"]);

// Гард раздела (B2, прогон 14.09): админ ИЛИ право «Телематика: изменять». Раньше тут
// стоял только админ, а страница уже пускала по праву — человек получал отказ
// сразу после выдачи. `canEditModule` включает админа и гейт подписки; когда
// дело в подписке, причину называем ею.
// Без aal2, как в responsibilities.
async function requireAdmin() {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  if (!canEditModule(session, "telematics")) {
    assertCanWrite(session); // read-only организация настройки не меняет
    throw new ActionError("Forbidden");
  }
  return session;
}

function cleanField(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}




export async function saveTelematicsSettings(input: {
  provider: string;
  enabled: boolean;
  baseUrl?: string;
  server?: string;
  database?: string;
  username?: string;
  password?: string;
  appId?: string;
  apiKey?: string;
}): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  if (!(SETTABLE_PROVIDERS as readonly string[]).includes(input.provider)) {
    return { ok: false, error: "error" };
  }

  // «Нет» = телематика отключена, пробеги вручную: фиксируем и выходим —
  // ключи и хосты не трогаем.
  if (input.provider === "none") {
    const sb = await createClient();
    const { error } = await sb.from("telematics_connections").upsert(
      { organization_id: orgId, provider: "none", enabled: false, config: {} },
      { onConflict: "organization_id" },
    );
    if (error) return { ok: false, error: "error" };
    revalidatePath("/settings/telematics");
    return { ok: true };
  }

  const baseUrlValue = cleanField(input.baseUrl);
  const serverValue = cleanField(input.server);
  if (input.provider === "reveal" && !validRevealBaseUrl(baseUrlValue)) {
    return { ok: false, error: "telemHostInvalid" };
  }
  if (input.provider === "geotab" && !validGeotabServer(serverValue)) {
    return { ok: false, error: "telemHostInvalid" };
  }
  if (input.provider === "kepgeo" && !validKepgeoBaseUrl(baseUrlValue)) {
    return { ok: false, error: "telemHostInvalid" };
  }

  const config: TelematicsConfig = {
    baseUrl: baseUrlValue || undefined,
    server: serverValue || undefined,
    database: cleanField(input.database) || undefined,
  };

  const supabase = await createClient();

  // Сменился провайдер или адрес — сохранённый ключ к новому адресу не относится.
  // Без ввода заново «пустое поле = оставить прежний» отправляло бы старый ключ
  // туда, куда его не выдавали.
  const { data: prev } = await supabase
    .from("telematics_connections")
    .select("provider, config")
    .eq("organization_id", orgId)
    .maybeSingle();
  const prevCfg = (prev?.config ?? {}) as TelematicsConfig;
  const targetChanged =
    !prev ||
    prev.provider !== input.provider ||
    (prevCfg.baseUrl ?? "") !== (config.baseUrl ?? "") ||
    (prevCfg.server ?? "") !== (config.server ?? "") ||
    (prevCfg.database ?? "") !== (config.database ?? "");
  const credsGiven = Boolean(
    cleanField(input.username) || cleanField(input.password) || cleanField(input.appId) || cleanField(input.apiKey),
  );
  if (prev && targetChanged && !credsGiven && (await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS"))) {
    return { ok: false, error: "telemReenterCredentials" };
  }

  const { data: saved, error } = await supabase
    .from("telematics_connections")
    .upsert(
      {
        organization_id: orgId,
        provider: input.provider,
        enabled: Boolean(input.enabled),
        config,
      },
      { onConflict: "organization_id" },
    )
    .select("organization_id");
  if (error) return { ok: false, error: "error" };
  if (!saved?.length) return { ok: false, error: "errNoRightsHere" };

  // Креды: пустые поля означают «оставить как есть» — пароль не перепечатывают
  // при каждом сохранении. Непустые — перезаписывают своё поле.
  const patch: TelematicsCredentials = {};
  const username = cleanField(input.username);
  const password = cleanField(input.password);
  const appId = cleanField(input.appId);
  // Ключ KEPgeo вместо логина и пароля: он выдан на фирму и не привязан к
  // человеку. Пустое поле, как и у пароля, означает «оставить прежний» —
  // ключ не перепечатывают при каждом сохранении.
  const apiKey = cleanField(input.apiKey);
  if (username) patch.username = username;
  if (password) patch.password = password;
  if (appId) patch.appId = appId;
  if (apiKey) patch.apiKey = apiKey;
  if (Object.keys(patch).length > 0) {
    let existing: TelematicsCredentials = {};
    // Новый адрес — старые поля ключа не переносим: только то, что ввели сейчас.
    if (!targetChanged) {
      try {
        existing = JSON.parse(
          (await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS")) ?? "{}",
        ) as TelematicsCredentials;
      } catch {
        existing = {};
      }
    }
    const admin = createAdminClient();
    const { error: secretError } = await admin.from("organization_secrets").upsert(
      {
        organization_id: orgId,
        name: "TELEMATICS_CREDENTIALS",
        value: JSON.stringify({ ...existing, ...patch }),
        updated_by: session.userId,
      },
      { onConflict: "organization_id,name" },
    );
    if (secretError) return { ok: false, error: "error" };
    invalidateOrgSecretCache();
  }

  revalidatePath("/settings/telematics");
  return { ok: true };
}

export async function testTelematicsConnection(): Promise<{
  ok: boolean;
  message: string;
  vehicles: TelematicsVehicle[];
}> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: conn } = await supabase
    .from("telematics_connections")
    .select("provider, config")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!conn || !LIVE_PROVIDERS.has(conn.provider as string)) {
    return { ok: false, message: "notFound", vehicles: [] };
  }

  let creds: TelematicsCredentials = {};
  try {
    creds = JSON.parse(
      (await getOrgSecret(orgId, "TELEMATICS_CREDENTIALS")) ?? "{}",
    ) as TelematicsCredentials;
  } catch {
    creds = {};
  }
  try {
    const driver = createDriver(
      conn.provider as TelematicsProviderId,
      (conn.config ?? {}) as TelematicsConfig,
      creds,
    );
    const vehicles = await driver.listVehicles();
    return { ok: true, message: "", vehicles };
  } catch (e) {
    return {
      ok: false,
      message: String(e instanceof Error ? e.message : e).slice(0, 300),
      vehicles: [],
    };
  }
}

export async function saveTelematicsMapping(
  rows: { vehicleId: string; externalId: string; externalName: string }[],
): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();

  // Пишем только по машинам своей организации.
  const { data: ownVehicles } = await supabase
    .from("vehicles")
    .select("id")
    .eq("organization_id", orgId);
  const ownIds = new Set((ownVehicles ?? []).map((v) => v.id as string));
  const valid = rows.filter((r) => ownIds.has(r.vehicleId));

  const toDelete = valid.filter((r) => !cleanField(r.externalId));
  const toUpsert = valid.filter((r) => cleanField(r.externalId));

  if (toDelete.length > 0) {
    const { error } = await supabase
      .from("vehicle_telematics_map")
      .delete()
      .eq("organization_id", orgId)
      .in(
        "vehicle_id",
        toDelete.map((r) => r.vehicleId),
      )
      .select("id");
    if (error) return { ok: false, error: explainDbError(error) };
  }
  if (toUpsert.length > 0) {
    const { error } = await supabase.from("vehicle_telematics_map").upsert(
      toUpsert.map((r) => ({
        organization_id: orgId,
        vehicle_id: r.vehicleId,
        external_id: cleanField(r.externalId),
        external_name: cleanField(r.externalName),
      })),
      { onConflict: "organization_id,vehicle_id" },
    );
    if (error) return { ok: false, error: explainDbError(error) };
  }

  revalidatePath("/settings/telematics");
  return { ok: true };
}

export async function syncTelematicsNow(): Promise<{
  ok: boolean;
  updated: number;
  error?: string;
  message?: string;
}> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: conn } = await supabase
    .from("telematics_connections")
    .select("enabled")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!conn || !conn.enabled) return { ok: false, updated: 0, error: "notFound" };

  // Кулдаун атомарно: update с условием «прошлый запуск старше cutoff» — при
  // параллельных вызовах слот забирает ровно один (0 строк = отказ).
  const cutoff = new Date(Date.now() - MANUAL_SYNC_COOLDOWN_MS).toISOString();
  const { data: claimed } = await supabase
    .from("telematics_connections")
    .update({ last_manual_sync_at: new Date().toISOString() })
    .eq("organization_id", orgId)
    .or(`last_manual_sync_at.is.null,last_manual_sync_at.lt.${cutoff}`)
    .select("id");
  if (!claimed || claimed.length === 0) {
    return { ok: false, updated: 0, error: "telemRateLimit" };
  }

  const result = await syncOrgTelematics(orgId);
  revalidatePath("/fleet");
  revalidatePath("/settings/telematics");
  if (!result.ok) {
    // Сообщение провайдера — админу его же интеграции (как в testTelematics).
    return { ok: false, updated: 0, error: "telemSyncFailed", message: result.message };
  }
  return { ok: true, updated: result.updated };
}
