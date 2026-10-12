// Объём бака → KEPgeo: база и шлюзы вокруг сверки (логика — kepgeo-tank.ts,
// спек 2026-10-12-tank-liters-to-kepgeo). Только сервер: сервисный ключ, ключ
// фирмы KEPgeo.
//
// Зовут: сохранение машины формой (одна машина), импорт и его откат, запись
// трекера в «Настройки → Телематика», ночной обход. Нигде отказ отсюда не
// ломает основное действие — машина сохраняется, пробеги пишутся; не дошло
// днём — долечит ночь.

import { after } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { createKepgeoCall, KEPGEO_TIMEOUT_MS, type KepgeoActor } from "./kepgeo";
import { runTankSync, type TankLocal } from "./kepgeo-tank";
import { kepgeoEnabledFor } from "./positions-query";
import { syncOrgPositions } from "./positions-sync";
import { parseCreds, trimMessage } from "./sync-server";
import type { TelematicsConfig } from "./types";

/**
 * Кто «нажал», когда человека нет (крон, импорт): журнал KEPgeo должен
 * отличать сверку от правки паспорта человеком.
 */
const SYSTEM_ACTOR: KepgeoActor = { userId: "kepwise-tank-sync", email: "system@kepwise.de" };

/** Сколько ждём KEPgeo, когда за действием стоит человек с открытой формой. */
const FORM_TIMEOUT_MS = 6_000;

export type TankSyncOutcome =
  /** KEPgeo у компании не подключён, выключен платформой или это демо. */
  | { state: "off" }
  /** Правка одной машины: трекера на ней нет — слать некуда, и это не ошибка. */
  | { state: "untracked" }
  | { state: "done"; pushed: number; refused: number; failed: number }
  /** Не смогли даже спросить KEPgeo: связь, ключ, 5xx. */
  | { state: "error"; message: string };

/** Дошёл ли объём: всё, кроме «не дошло» и «отклонено». Форма по этому решает, что сказать. */
export function tankSyncLanded(outcome: TankSyncOutcome): boolean {
  if (outcome.state === "error") return false;
  if (outcome.state === "done") return outcome.failed === 0 && outcome.refused === 0;
  return true;
}

/**
 * Сверить объёмы баков компании с KEPgeo. `orgId` — организация машины или
 * сама компания: подключение KEPgeo одно на компанию, из депо берём родителя.
 * `vehicleId` — правка одной машины: остальной парк не трогаем.
 */
export async function syncTankLiters(
  orgId: string,
  opts: {
    vehicleId?: string;
    actor?: KepgeoActor;
    /** Сначала синк точек: после импорта у новых машин сшивки с трекером ещё нет. */
    stitchFirst?: boolean;
  } = {},
): Promise<TankSyncOutcome> {
  try {
    const admin = createAdminClient();
    const { data: org } = await admin.from("organizations").select("id, parent_id").eq("id", orgId).maybeSingle();
    if (!org) return { state: "off" };
    const companyId = (org.parent_id as string | null) ?? (org.id as string);

    const [{ data: company }, { data: conn }, enabled] = await Promise.all([
      admin.from("organizations").select("is_demo").eq("id", companyId).maybeSingle(),
      admin.from("telematics_connections").select("provider, enabled, config").eq("organization_id", companyId).maybeSingle(),
      kepgeoEnabledFor(companyId),
    ]);
    // Демо не ходит к провайдеру от имени сервера (212) — ни ночью, ни днём.
    if (!enabled || company?.is_demo || !conn || !conn.enabled || conn.provider !== "kepgeo") {
      return { state: "off" };
    }

    const { data: orgRows } = await admin.rpc("company_org_ids", { p_company: companyId });
    const orgIds = [...new Set([companyId, ...((orgRows ?? []) as string[])])];
    // Ошибку чтения не глотаем: пустой список из-за отказа базы выглядел бы как
    // «нечего слать», и объём молча не уезжал бы ни днём, ни ночью.
    const readStitch = async () => {
      const { data, error } = await readAll<{ vehicle_id: string | null; external_id: string }>((from, to) =>
        admin
          .from("vehicle_positions")
          .select("vehicle_id, external_id")
          .in("organization_id", orgIds)
          .not("vehicle_id", "is", null)
          .order("external_id")
          .range(from, to),
      );
      if (error) throw new Error(`vehicle_positions: ${error.message}`);
      return data.map((m) => ({ vehicleId: m.vehicle_id as string, externalId: m.external_id }));
    };
    // Синк точек не бросает, а отвечает `ok: false`. Не смог — запоминаем: машина,
    // оставшаяся несшитой после неудачного синка, — это «не дошло», а не «нет трекера».
    let stitchFailure: string | null = null;
    const stitchNow = async () => {
      try {
        const synced = await syncOrgPositions(companyId);
        if (!synced.ok) stitchFailure = synced.message || "positions sync failed";
      } catch (e) {
        stitchFailure = trimMessage(e);
      }
      if (stitchFailure) console.error("[kepgeo tank] stitch", stitchFailure);
    };

    if (opts.stitchFirst) await stitchNow();
    let stitch = await readStitch();
    if (opts.vehicleId && !stitch.some((m) => m.vehicleId === opts.vehicleId)) {
      // Сшивку ставит только синк точек. У только что заведённой машины её ещё
      // нет — без него объём ждал бы ночи, а человек считал бы, что он ушёл.
      if (!opts.stitchFirst) {
        await stitchNow();
        stitch = await readStitch();
      }
      if (!stitch.some((m) => m.vehicleId === opts.vehicleId)) {
        return stitchFailure ? { state: "error", message: stitchFailure } : { state: "untracked" };
      }
    }
    if (stitch.length === 0) return { state: "done", pushed: 0, refused: 0, failed: 0 };

    // Машины — в пределах организаций компании, а не по одному только номеру:
    // сшивка на миг может указывать на машину, уже переданную другой фирме.
    const { data: vehicles, error: vehiclesError } = await readAll<{
      id: string;
      tank_liters: number | null;
      fuel_type: string | null;
    }>((from, to) =>
      admin
        .from("vehicles")
        .select("id, tank_liters, fuel_type")
        .in("organization_id", orgIds)
        .eq("is_archived", false)
        .order("id")
        .range(from, to),
    );
    if (vehiclesError) throw new Error(`vehicles: ${vehiclesError.message}`);
    const local: TankLocal[] = vehicles.map((v) => ({
      vehicleId: v.id,
      tankLiters: v.tank_liters ?? null,
      fuelType: v.fuel_type ?? null,
    }));

    const call = createKepgeoCall(
      (conn.config ?? {}) as TelematicsConfig,
      await parseCreds(companyId),
      opts.actor ?? SYSTEM_ACTOR,
      // Правка одной машины идёт внутри действия формы: человек ждёт ответа,
      // и висящий KEPgeo не должен держать его четверть минуты.
      opts.vehicleId ? FORM_TIMEOUT_MS : KEPGEO_TIMEOUT_MS,
    );
    const counts = await runTankSync({ local, stitch, call, onlyVehicleId: opts.vehicleId });
    if (counts.failed || counts.refused) {
      console.error("[kepgeo tank] not all landed", { companyId, ...counts });
    }
    return { state: "done", ...counts };
  } catch (e) {
    const message = trimMessage(e);
    console.error("[kepgeo tank] sync", message);
    return { state: "error", message };
  }
}

/**
 * Сверка всего парка после ответа человеку: импорт и его откат её не ждут.
 * `after` живёт только внутри запроса; вне его (тест, скрипт) просто запускаем.
 */
export function syncTankLitersLater(orgId: string, actor?: KepgeoActor): void {
  const run = () => syncTankLiters(orgId, { actor, stitchFirst: true }).then(() => undefined);
  try {
    after(run);
  } catch {
    void run();
  }
}
