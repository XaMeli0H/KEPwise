// Синк пробегов из телематики в append-only историю одометра. Работает через
// service-role (ночной крон и кнопка «Обновить сейчас»); RLS обходится
// осознанно — гарды выше: CRON_SECRET у роута, requireAdmin у экшена.

import { readOnlyOrgIds, type SubscriptionAccessRow } from "@/lib/billing/access";
import { createAdminClient } from "@/lib/supabase/admin";
import { getOrgSecret } from "@/lib/platform/secrets";
import type { Deadline } from "./budget";
import { createDriver } from "./driver";
import { computeOdometerUpdates } from "./logic";
import { isLiveProvider } from "./types";
import type { TelematicsConfig, TelematicsCredentials, TelematicsProviderId } from "./types";

export interface OrgSyncResult {
  ok: boolean;
  updated: number;
  message: string;
}

export function trimMessage(e: unknown): string {
  return String(e instanceof Error ? e.message : e).slice(0, 300);
}

export async function parseCreds(organizationId: string): Promise<TelematicsCredentials> {
  const raw = await getOrgSecret(organizationId, "TELEMATICS_CREDENTIALS");
  if (!raw) return {};
  try {
    return JSON.parse(raw) as TelematicsCredentials;
  } catch {
    return {};
  }
}

/** Синк одной организации: тянем пробеги, пишем выросшие, обновляем статус. */
export async function syncOrgTelematics(
  organizationId: string,
  opts: { deadline?: Deadline } = {},
): Promise<OrgSyncResult> {
  const admin = createAdminClient();
  const { data: conn } = await admin
    .from("telematics_connections")
    .select("provider, enabled, config")
    .eq("organization_id", organizationId)
    .maybeSingle();
  // «none» — телематика не подключена, пробеги вручную; стаб в БД не живёт.
  // Список берём из одного места с настройками: 24.09 он разошёлся — выбрать
  // KEPgeo в настройках было можно, а ночной обход его пропускал и отвечал
  // «disabled». Фирма увидела бы зелёную «Проверить связь» и ни одного пробега.
  if (!conn || !conn.enabled || !isLiveProvider(conn.provider)) {
    return { ok: false, updated: 0, message: "disabled" };
  }

  const finish = async (result: OrgSyncResult): Promise<OrgSyncResult> => {
    await admin
      .from("telematics_connections")
      .update({
        last_sync_at: new Date().toISOString(),
        last_sync_status: result.ok ? "ok" : "error",
        last_sync_message: result.ok ? String(result.updated) : result.message,
      })
      .eq("organization_id", organizationId);
    return result;
  };

  try {
    // Сшивка — та же, что у карты (01.10): строки `vehicle_positions`, которые
    // минутный крон сшил по госномеру. Ручного сопоставления больше нет, и
    // пробег не может приехать не той машине, которую карта показывает.
    // Парк — компания и её депо: ключ KEPgeo один на компанию.
    const { data: orgRows } = await admin.rpc("company_org_ids", { p_company: organizationId });
    const orgIds = [...new Set([organizationId, ...((orgRows ?? []) as string[])])];
    const [{ data: vehicles }, { data: pointRows }] = await Promise.all([
      admin
        .from("vehicles")
        .select("id, current_odometer, organization_id")
        .in("organization_id", orgIds)
        .eq("is_archived", false),
      admin
        .from("vehicle_positions")
        .select("vehicle_id, external_id")
        .in("organization_id", orgIds)
        .not("vehicle_id", "is", null),
    ]);
    const vehicleOrg = new Map((vehicles ?? []).map((v) => [v.id as string, v.organization_id as string]));
    const mapping = (pointRows ?? []).map((m) => ({
      vehicleId: m.vehicle_id as string,
      externalId: m.external_id as string,
    }));
    if (mapping.length === 0) {
      return finish({ ok: true, updated: 0, message: "no mapping" });
    }

    const driver = createDriver(
      conn.provider as TelematicsProviderId,
      (conn.config ?? {}) as TelematicsConfig,
      await parseCreds(organizationId),
    );
    const readings = await driver.getOdometers(
      mapping.map((m) => m.externalId),
      { deadline: opts.deadline },
    );
    const updates = computeOdometerUpdates(
      (vehicles ?? []).map((v) => ({
        id: v.id as string,
        currentOdometer: Number(v.current_odometer) || 0,
      })),
      mapping,
      readings,
    );

    if (updates.length > 0) {
      // `update vehicles.current_odometer` отсюда убран: счётчик поднимает
      // триггер 157 по живым точкам. Ручная правка после вставки спорила с ним —
      // аннулированная опечатка возвращалась в счётчик следующим же синком, а
      // `km_until_service` и напоминание о ТО прыгали без видимой причины.
      // `.select("id")` и сверка числа строк: сервисный ключ RLS не проверяет, но
      // частичная вставка иначе прошла бы как «обновлено N».
      const { data: written, error: insertError } = await admin
        .from("vehicle_odometer_entries")
        .insert(
          updates.map((u) => ({
            organization_id: vehicleOrg.get(u.vehicleId) ?? organizationId,
            vehicle_id: u.vehicleId,
            odometer: u.odometer,
            recorded_by: null,
            source: "telematics",
            comment: "GPS",
          })),
        )
        .select("id");
      if (insertError) throw new Error(insertError.message);
      if ((written?.length ?? 0) < updates.length) {
        throw new Error(`odometer points written ${written?.length ?? 0}/${updates.length}`);
      }
    }
    return finish({ ok: true, updated: updates.length, message: "" });
  } catch (e) {
    return finish({ ok: false, updated: 0, message: trimMessage(e) });
  }
}

/**
 * Ночной обход всех организаций с включённой телематикой. `deadline` — бюджет
 * крона (аудит 27.09, M3): вышло время — оставшиеся фирмы не начинаем и
 * считаем в `skipped`, чтобы «Здоровье» покраснело, а не молчало.
 */
export async function runTelematicsSweep(opts: { deadline?: Deadline } = {}): Promise<{
  orgs: number;
  updated: number;
  errors: number;
  skipped: number;
}> {
  const admin = createAdminClient();
  const { data: connections } = await admin
    .from("telematics_connections")
    .select("organization_id, provider")
    .eq("enabled", true);
  // KEPgeo — только фирмам с флагом платформы (180): «Отключить» в кабинете
  // иначе не касалось пробегов, и фирма тянула их сохранённым ключом дальше.
  const { data: kepgeoOrgs } = await admin.from("organizations").select("id").eq("kepgeo_enabled", true);
  const kepgeoAllowed = new Set((kepgeoOrgs ?? []).map((o) => o.id as string));
  // Публичное демо (212): посетитель мог завести подключение с чужими ключами —
  // ночью сервер не ходит от имени демо к внешним провайдерам. Депо демо тоже is_demo.
  const { data: demoOrgs } = await admin.from("organizations").select("id").eq("is_demo", true);
  const demo = new Set((demoOrgs ?? []).map((o) => o.id as string));
  // Биллинг-гейт и для крона: организации в read_only сервис не тянут. Уровень —
  // правилом приложения (статус и даты, `readOnlyOrgIds`), не колонкой `status`.
  const { data: subs } = await admin
    .from("subscriptions")
    .select("organization_id, status, trial_ends_at, current_period_end, read_only_since");
  const readOnly = readOnlyOrgIds((subs ?? []) as SubscriptionAccessRow[], new Date());
  // Подписка — на компании: депо read_only-компании тоже не тянем (127/128).
  if (readOnly.size) {
    const { data: depots } = await admin
      .from("organizations")
      .select("id, parent_id")
      .in("parent_id", [...readOnly]);
    for (const d of depots ?? []) readOnly.add(d.id as string);
  }
  let updated = 0;
  let errors = 0;
  let skipped = 0;
  for (const c of connections ?? []) {
    if (readOnly.has(c.organization_id as string)) continue;
    if (demo.has(c.organization_id as string)) continue;
    if (c.provider === "kepgeo" && !kepgeoAllowed.has(c.organization_id as string)) continue;
    if (opts.deadline?.expired()) {
      skipped += 1;
      continue;
    }
    const result = await syncOrgTelematics(c.organization_id as string, { deadline: opts.deadline });
    if (result.ok) updated += result.updated;
    else if (result.message !== "disabled") errors += 1;
    // Объёмы баков → KEPgeo (спек 2026-10-12): ночь долечивает то, что не
    // долетело днём — KEPgeo лежал, трекер привязали позже. Сверка ничего не
    // бросает и на счёт пробегов не влияет. Импорт — на месте: модуль сам
    // читает `parseCreds` отсюда, статический импорт замкнул бы круг.
    if (c.provider === "kepgeo" && !opts.deadline?.expired()) {
      const { syncTankLiters } = await import("./kepgeo-tank-sync");
      await syncTankLiters(c.organization_id as string);
    }
  }
  return { orgs: (connections ?? []).length, updated, errors, skipped };
}
