"use server";

// Настройки телематики (админ организации или право «Телематика: изменять»):
// пауза синка, проверка связи, ручной синк. С 01.10 провайдер один — KEPgeo;
// ключ выдаёт платформа, машины сшиваются по госномеру, ручного маппинга нет.
// Ошибки наружу — только i18n-ключи; исключение: testTelematics отдаёт
// сообщение провайдера, это отладка СВОЕЙ интеграции.

import { revalidatePath } from "next/cache";
import { isLiveProvider } from "@/lib/telematics/types";
import { ActionError } from "@/lib/actions/action-error";
import { kepgeoFlagFor } from "@/lib/telematics/positions-query";
import { clearCompanyPositions } from "@/lib/telematics/positions-sync";
import { createClient } from "@/lib/supabase/server";
import { assertCanWrite, assertNotDemo, canEditModule, getSessionContext } from "@/lib/auth/session";
import { getOrgSecret } from "@/lib/platform/secrets";
import { createDriver } from "@/lib/telematics/driver";
import { syncOrgTelematics } from "@/lib/telematics/sync-server";
import { manualClaimRefusal } from "@/lib/telematics/logic";
import type {
  TelematicsConfig,
  TelematicsCredentials,
  TelematicsProblem,
  TelematicsProviderId,
  TelematicsVehicle,
} from "@/lib/telematics/types";

const MANUAL_SYNC_COOLDOWN_MS = 10 * 60_000;

// Гард раздела (B2, прогон 14.09): админ ИЛИ право «Телематика: изменять». Раньше тут
// стоял только админ, а страница уже пускала по праву — человек получал отказ
// сразу после выдачи. `canEditModule` включает админа и гейт подписки; когда
// дело в подписке, причину называем ею.
// Без aal2, как в responsibilities.
async function requireAdmin() {
  const session = await getSessionContext();
  if (!session?.organization) throw new ActionError("Forbidden");
  // Демо (212): подключение демо-фирмы к провайдеру через наш сервер не трогаем.
  assertNotDemo(session);
  if (!canEditModule(session, "telematics")) {
    assertCanWrite(session); // read-only организация настройки не меняет
    throw new ActionError("Forbidden");
  }
  return session;
}

/**
 * Галочка «Синхронизация включена» — единственное, что фирма меняет сама
 * (01.10, телематика только своя). Ключ и адрес KEPgeo выдаёт платформа
 * («Подключить» в кабинете), поэтому выбора провайдера и полей ключа у фирмы
 * нет: ни чужой сервер подставить, ни ключ перепутать.
 */
export async function setTelematicsEnabled(enabled: boolean): Promise<{ ok: boolean; error?: string }> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  // KEPgeo — только у компании и только с флагом платформы (180).
  if (session.organization!.parent_id) return { ok: false, error: "orgKepgeoDepot" };
  if (!(await kepgeoFlagFor(orgId))) return { ok: false, error: "telemKepgeoOffByPlatform" };

  const supabase = await createClient();
  const { data: saved, error } = await supabase
    .from("telematics_connections")
    .update({ enabled: Boolean(enabled) })
    .eq("organization_id", orgId)
    .eq("provider", "kepgeo")
    .select("organization_id");
  if (error) return { ok: false, error: "error" };
  // Ноль строк — подключения KEPgeo нет (платформа ещё не выдала ключ) или
  // RLS отказал; ни то ни другое не «сохранено».
  if (!saved?.length) return { ok: false, error: "telemKepgeoNotConnected" };
  // Пауза гасит карту сразу, а не через минуту крона.
  if (!enabled) await clearCompanyPositions(orgId);

  revalidatePath("/settings/telematics");
  return { ok: true };
}

export async function testTelematicsConnection(): Promise<{
  ok: boolean;
  message: string;
  vehicles: TelematicsVehicle[];
  /** Машины провайдера вне связи (без госномера и т. п.) — чтобы их не искали. */
  problems: TelematicsProblem[];
}> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: conn } = await supabase
    .from("telematics_connections")
    .select("provider, config")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!conn || !isLiveProvider(conn.provider)) {
    return { ok: false, message: "notFound", vehicles: [], problems: [] };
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
    const problems = driver.listProblems ? await driver.listProblems() : [];
    return { ok: true, message: "", vehicles, problems };
  } catch (e) {
    return {
      ok: false,
      message: String(e instanceof Error ? e.message : e).slice(0, 300),
      vehicles: [],
      problems: [],
    };
  }
}

export async function syncTelematicsNow(): Promise<{
  ok: boolean;
  updated: number;
  error?: string;
  message?: string;
  /** Синк прошёл, но ни одна машина не сшита с трекером — назвать причину, а не «0». */
  noMapping?: boolean;
}> {
  const session = await requireAdmin();
  const orgId = session.organization!.id;
  const supabase = await createClient();
  const { data: conn } = await supabase
    .from("telematics_connections")
    .select("enabled, last_manual_sync_at")
    .eq("organization_id", orgId)
    .maybeSingle();
  if (!conn || !conn.enabled) return { ok: false, updated: 0, error: "notFound" };

  // Кулдаун атомарно: update с условием «прошлый запуск старше cutoff» — при
  // параллельных вызовах слот забирает ровно один (0 строк = отказ).
  const cutoff = new Date(Date.now() - MANUAL_SYNC_COOLDOWN_MS).toISOString();
  const { data: claimed, error: claimError } = await supabase
    .from("telematics_connections")
    .update({ last_manual_sync_at: new Date().toISOString() })
    .eq("organization_id", orgId)
    .or(`last_manual_sync_at.is.null,last_manual_sync_at.lt.${cutoff}`)
    .select("id");
  // Ошибка базы — не «слишком часто» (аудит 27.09): раньше любой сбой записи
  // отметки выглядел для человека как кулдаун, и он ждал впустую.
  if (claimError) {
    console.error("[telematics] manual sync claim failed:", claimError.message);
    return { ok: false, updated: 0, error: "error" };
  }
  if (!claimed || claimed.length === 0) {
    // Ноль строк — либо слот забрал другой (кулдаун), либо RLS молча отказал в
    // UPDATE. Различаем по отметке, прочитанной до попытки: она свежая —
    // кулдаун; старая или пустой — это отказ, и «подожди» было бы враньём.
    const refusal = manualClaimRefusal(conn.last_manual_sync_at as string | null, Date.now(), MANUAL_SYNC_COOLDOWN_MS);
    if (refusal === "forbidden") console.error("[telematics] manual sync claim refused (0 rows, no cooldown)");
    return { ok: false, updated: 0, error: refusal };
  }

  const result = await syncOrgTelematics(orgId);
  revalidatePath("/fleet");
  revalidatePath("/settings/telematics");
  if (!result.ok) {
    // Сообщение провайдера — админу его же интеграции (как в testTelematics).
    return { ok: false, updated: 0, error: "telemSyncFailed", message: result.message };
  }
  return { ok: true, updated: result.updated, noMapping: result.message === "no mapping" };
}
