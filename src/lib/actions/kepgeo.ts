"use server";

// Карта KEPgeo: кнопка «Обновить» (179) и команды листа машины (183, спек
// 2026-09-26 § 4/§ 7/§ 9). Право — «KEPgeo» (карта), не «Телематика»
// (настройки): диспетчер, у которого есть только карта, должен уметь её
// обновить; команды — уровень «KEPgeo: изменять». Запись в
// `telematics_connections` и журнал команд идут сервисным ключом после гарда —
// у таблицы точек и у журнала политик записи нет намеренно (179/183).
//
// Гард команды (§ 9): право «изменять» + биллинг + флаг платформы + машина —
// строка `vehicle_positions` АКТИВНОЙ организации человека. `external_id` из
// тела запроса — только ключ поиска; всё остальное (организация, номер,
// машина парка) берётся из найденной строки. Ключ и адрес — у компании
// (`parent_id ?? id`), строка журнала — у организации точки (депо видит своё).
//
// Без биллинг-гейта — только уровень `undo` (решение 9 и его расширение
// владельцем после /qa 26.09): разблокировка (обездвиженный фургон дороже
// подписки), список и отзыв ссылок клиенту (ссылка «не туда» не должна жить
// до оплаты), снятие ночного графика (`kepgeo-events.ts`). Всё, что добавляет
// или меняет, — `edit`. Пересмотреть — в `vehicleContext(…, "undo")`.

import { revalidatePath } from "next/cache";
import { ActionError } from "@/lib/actions/action-error";
import { getSessionContext, hasModuleAccess, hasModuleEditRight, assertCanWrite } from "@/lib/auth/session";
import { logged, vehicleContext, type VehicleContext } from "@/lib/telematics/kepgeo-guard";
import { createAdminClient } from "@/lib/supabase/admin";
import type { KepgeoBlockResult, KepgeoRefreshResult } from "@/lib/telematics/kepgeo";
import { MANUAL_REFRESH_COOLDOWN_MS, syncOrgPositions } from "@/lib/telematics/positions-sync";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import type { KepgeoCommandOutcome } from "@/types/database";

export interface RefreshPositionsResult {
  ok: boolean;
  /** Отказ по кулдауну — не ошибка: кто-то только что обновил, точки уже свежие. */
  cooldown?: boolean;
  /** Сообщение провайдера — только держателю «Телематика: изменять». */
  message?: string;
}

export async function refreshPositionsNow(): Promise<RefreshPositionsResult> {
  const session = await getSessionContext();
  // Истёкшая сессия — «войди заново», а не «нет прав»: коды разные.
  if (!session?.organization) throw new ActionError("Unauthorized");
  if (!hasModuleAccess(session, "kepgeo")) throw new ActionError("Forbidden");
  // Наблюдатель платформы без сессии поддержки только смотрит: кнопка ему не
  // рисуется, а прямой вызов — отказ (норма «запись = can_edit», 083).
  if (session.observerMode && !session.supportMode) throw new ActionError("kgObserverSupportOnly");
  // Биллинг-гейт как у крона: фирму в read_only обход не тянет, и кнопка не
  // должна быть обходным путём (кнопка при read_only не рисуется — второй слой).
  assertCanWrite(session);

  // Подключение живёт у компании (спек, решение 3): депо обновляет через неё.
  const connOrgId = session.company?.id ?? session.organization.id;
  // Флаг платформы (180): право у человека могло остаться после отключения фирмы.
  if (!(await kepgeoEnabledFor(connOrgId))) throw new ActionError("Forbidden");
  const admin = createAdminClient();
  // Кулдаун атомарно: update с условием «прошлое нажатие старше cutoff» — при
  // параллельных нажатиях слот забирает ровно один (0 строк = отказ).
  const cutoff = new Date(Date.now() - MANUAL_REFRESH_COOLDOWN_MS).toISOString();
  const { data: claimed } = await admin
    .from("telematics_connections")
    .update({ positions_manual_at: new Date().toISOString() })
    .eq("organization_id", connOrgId)
    .eq("provider", "kepgeo")
    .eq("enabled", true)
    .or(`positions_manual_at.is.null,positions_manual_at.lt.${cutoff}`)
    .select("id");
  if (!claimed || claimed.length === 0) {
    // Кто-то нажал секунды назад — точки в базе уже свежие. Перечитать и
    // показать «обновлено N с назад», без слова «ошибка» (прогулка 25.09).
    revalidatePath("/kepgeo");
    return { ok: true, cooldown: true };
  }

  const result = await syncOrgPositions(connOrgId);
  revalidatePath("/kepgeo");
  if (!result.ok) {
    // Сырой текст провайдера — держателю «Телематика: изменять» (спек 25.09,
    // решение 1): он один может с этим что-то сделать в настройках.
    return { ok: false, message: hasModuleEditRight(session, "telematics") ? result.message : undefined };
  }
  return { ok: true };
}

// ═══ Команды листа машины (183) ═══════════════════════════════════════════

/** Строка точки, по которой выполняется команда, — из базы, не из запроса. */
/** Реле подтверждено провайдером — кладём в строку точки сразу, не ждём крона. */
async function storeRelay(ctx: VehicleContext, relay: boolean): Promise<void> {
  await createAdminClient()
    .from("vehicle_positions")
    .update({ relay })
    .eq("organization_id", ctx.row.organization_id)
    .eq("external_id", ctx.row.external_id);
  revalidatePath("/kepgeo");
}

function blockOutcome(r: KepgeoBlockResult): { outcome: KepgeoCommandOutcome; message: string } {
  switch (r.outcome) {
    case "ok": return { outcome: "ok", message: r.relay ? "relay=1" : "relay=0" };
    case "queued": return { outcome: "queued", message: "" };
    case "refused": return { outcome: "refused", message: r.reason };
    case "unconfirmed": return { outcome: "unconfirmed", message: "" };
  }
}

/** Заблокировать запуск (реле). Ответ — исход словами для листа, не исключение. */
export async function blockVehicle(externalId: string): Promise<KepgeoBlockResult> {
  const ctx = await vehicleContext(externalId, "edit");
  return logged(ctx, "block", async () => {
    const result = await ctx.commands.blockVehicle(ctx.row.external_id);
    if (result.outcome === "ok") await storeRelay(ctx, result.relay);
    return { result, ...blockOutcome(result) };
  });
}

/** Разблокировать — доступно и при read_only (решение 9). */
export async function unblockVehicle(externalId: string): Promise<KepgeoBlockResult> {
  const ctx = await vehicleContext(externalId, "undo");
  return logged(ctx, "unblock", async () => {
    const result = await ctx.commands.unblockVehicle(ctx.row.external_id);
    if (result.outcome === "ok") await storeRelay(ctx, result.relay);
    return { result, ...blockOutcome(result) };
  });
}

/** Запросить у трекера свежую точку. Кулдаун и дневной лимит — правила Telematic. */
export async function refreshVehicle(externalId: string): Promise<KepgeoRefreshResult> {
  const ctx = await vehicleContext(externalId, "edit");
  return logged<KepgeoRefreshResult>(ctx, "refresh", async () => {
    const result = await ctx.commands.refreshVehicle(ctx.row.external_id);
    return { result, outcome: result.ok ? "ok" : "refused", message: result.ok ? "" : result.reason };
  });
}

// Адрес, «как далеко до меня» и ссылки клиенту из листа убраны (владелец 30.09):
// их действия удалены вместе с кнопками, чтобы выпуск ссылки не оставался
// вызываемым в обход интерфейса.
