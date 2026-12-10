// src/lib/inspection/missing-push-server.ts — один push ответственному за автопарк,
// когда в обходе не отмечены огнетушитель, сетка или папка водителя (10.12, решение №731).
//
// Зовётся из `addInspection` через `after()`: обход уже записан, человек не ждёт.
// Шлём, только если этот обход — действующий последний обход машины, ему не больше
// недели (обход задним числом за прошлый год не будит людей) и вещей не хватает.
// Ключ журнала — машина + набор + начало серии (`missingKey`): следующий обход с той
// же нехваткой push не повторяет, другой набор — повторяет. Адресаты и журнал —
// те же, что у сроков огнетушителя (`fx-reminders-server`).
import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { sendPushToUsers } from "@/lib/push/send-server";
import { addDays } from "@/lib/fuel-audit/period";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, tFormat, type Locale } from "@/lib/i18n/messages";
import { locationsOpenHref } from "@/lib/auth/scope";
import { readAll } from "@/lib/supabase/paged";
import {
  MISSING_PUSH_MAX_AGE_DAYS,
  missingByVehicle,
  missingKey,
  type MissingState,
  type RoundRow,
} from "@/lib/fleet/attention";
import { missingItemsText } from "@/lib/fleet/attention-text";
import {
  CLAIM_STALE_MS,
  claimPushKey,
  fleetRecipientUserIds,
  fxSendOutcome,
  localesOf,
  pushAllowed,
} from "./fx-reminders-server";

type Round = RoundRow & { inspected_on: string };

/** Push о нехватке после записи обхода. Ошибки — в лог: обход уже сохранён. */
export async function pushMissingAfterInspection(orgId: string, vehicleId: string, inspectionId: string, now: Date = new Date()) {
  try {
    await run(orgId, vehicleId, inspectionId, now);
  } catch (e) {
    console.error("[missing-push] failed:", orgId, vehicleId, e instanceof Error ? e.message : e);
  }
}

async function run(orgId: string, vehicleId: string, inspectionId: string, now: Date) {
  const admin = createAdminClient();
  const [{ data: org }, { data: vehicle }] = await Promise.all([
    admin.from("organizations").select("id, name, timezone, parent_id, is_demo").eq("id", orgId).maybeSingle(),
    admin.from("vehicles").select("id, organization_id, plate_number, is_archived").eq("id", vehicleId).maybeSingle(),
  ]);
  if (!org || org.is_demo) return; // публичное демо (212): push выключен
  if (!vehicle || vehicle.is_archived || vehicle.organization_id !== orgId) return;

  const rounds = await readAll<Round>((from, to) =>
    admin
      .from("vehicle_inspections")
      .select("id, vehicle_id, equipment, origin, inspected_on")
      .eq("vehicle_id", vehicleId)
      .is("voided_at", null)
      .order("inspected_on", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to) as never,
  );
  if (rounds.error) throw new Error(rounds.error.message);
  const today = todayIn(org.timezone ?? "Europe/Berlin", now);
  const state = missingToPush(rounds.data, vehicleId, inspectionId, today);
  if (!state) return;
  if (!(await pushAllowed(org, now))) return;

  const key = missingKey(vehicleId, state);
  const staleBefore = new Date(now.getTime() - CLAIM_STALE_MS).toISOString();
  if (!(await claimPushKey(orgId, key, today, staleBefore))) return;

  const userIds = await fleetRecipientUserIds(orgId);
  let delivered = new Set<string>();
  if (userIds.length) {
    const localeOf = await localesOf(userIds);
    try {
      delivered = await sendPushToUsers(
        userIds,
        (userId) => missingPushPayload(localeOf.get(userId) ?? resolveLocale(null), org, vehicle.plate_number, vehicleId, state),
        { topic: `miss${vehicleId.replace(/[^A-Za-z0-9_-]/g, "")}`.slice(0, 32) },
      );
    } catch (e) {
      console.error("[missing-push] push failed:", orgId, e instanceof Error ? e.message : e);
    }
  }
  await admin
    .from("reminder_push_sends")
    .update(fxSendOutcome(userIds, delivered))
    .eq("organization_id", orgId)
    .eq("key", key);
}

/**
 * Чистая часть (экспорт — для теста): есть ли что слать. Только если только что
 * записанный обход — последний действующий у машины, он свежий и вещей не хватает.
 * `rounds` — новые сверху, аннулированные уже отброшены.
 */
export function missingToPush(
  rounds: readonly Round[],
  vehicleId: string,
  inspectionId: string,
  today: string,
): MissingState | null {
  const state = missingByVehicle(rounds).get(vehicleId);
  if (!state || state.latestId !== inspectionId) return null;
  const latest = rounds.find((r) => r.id === inspectionId);
  if (!latest || latest.inspected_on < addDays(today, -MISSING_PUSH_MAX_AGE_DAYS)) return null;
  return state;
}

/** Текст push (экспорт — для теста). Тап — карточка обхода машины в её локации. */
export function missingPushPayload(
  locale: Locale,
  org: { id: string; name: string },
  plate: string,
  vehicleId: string,
  state: MissingState,
) {
  return {
    title: `KEPwise · ${org.name}`,
    body: tFormat(locale, "missPushOne", { plate, items: missingItemsText(locale, state.items) }),
    tag: `miss:${vehicleId}`,
    url: locationsOpenHref(org.id, `/inspection/${vehicleId}`),
    companyId: org.id,
  };
}
