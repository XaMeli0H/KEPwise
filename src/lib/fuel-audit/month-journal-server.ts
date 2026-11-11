// src/lib/fuel-audit/month-journal-server.ts — запись ЧЕЛОВЕКА в журнал месяца аудита топлива
// (`fuel_audit_month_events`, 250; спек § 3.3).
//
// НЕ "use server": зовётся только изнутри действий, уже прошедших гард записи в «Топливо»
// (`requireFuelEdit`). Клиент — обычный, под RLS сессии: политика вставки 250 сама держит
// подпись (`actor_id = verified_uid()`), ручной код причины и право правки топлива компании.
// Служебным ключом отсюда не пишется ничего — системное «открыт снова» пишет функция базы
// `fuel_month_reopen` (month-reopen-server.ts).
//
// Что гарантирует этот файл:
//   • `organization_id` — ГОЛОВА компании (`fuelOrgId`), иначе триггер «только голова» откажет;
//   • `actor_id` — вызывающий, из сессии, никогда из входных данных;
//   • `created_at` не передаётся — время ставит база;
//   • имя автора (`details.actor_name`) отсюда НЕ пишется: его ставит база по `actor_id`
//     (триггер 250 `fuel_audit_month_events_stamp`) и присланное значение перезаписывает —
//     иначе прямой запрос мимо этого файла подложил бы в журнал чужое имя;
//   • результат вставки проверяется: отказ без строк не выдаётся за успех.
import "server-only";
import { createClient } from "@/lib/supabase/server";
import { fuelOrgId } from "./fuel-org";
import { monthDate } from "./month-actions";
import type { MonthKey } from "./month";
import type { OrgSessionContext } from "@/lib/auth/session";
import type { FuelAuditMonthEvent, FuelAuditMonthEventKind } from "@/types/database";

export type MonthEventInput = {
  month: MonthKey;
  kind: FuelAuditMonthEventKind;
  /** Только у `half_*`. */
  half?: 1 | 2;
  /** Только у `vehicle_*`. */
  vehicleId?: string;
  /** Человек пишет только эти два кода (политика 250). */
  reasonCode?: "manual" | "verdict_returned";
  reason?: string;
  details?: Record<string, unknown>;
};

export type MonthJournalResult = "ok" | "refused" | "error";

/** Записанная строка: момент и `details` ставит база (имя автора — триггер 250). */
export type WrittenMonthEvent = Pick<FuelAuditMonthEvent, "id" | "created_at" | "details">;

/**
 * Вставляет события одним запросом. `refused` — отказ политики (право отозвали, пока экран
 * был открыт), `error` — всё остальное; сырой текст базы уходит в лог сервера. `written` —
 * куда сложить записанные строки (только при `ok`): письму итога нужны их момент и имя автора.
 */
export async function writeMonthEvents(
  session: OrgSessionContext,
  events: readonly MonthEventInput[],
  written?: WrittenMonthEvent[],
): Promise<MonthJournalResult> {
  if (events.length === 0) return "ok";
  const orgId = fuelOrgId(session);
  // Все ключи — в каждой строке: пакетная вставка PostgREST подставляет NULL вместо
  // умолчания схемы там, где ключа в строке нет.
  const rows = events.map((e) => ({
    organization_id: orgId,
    month: monthDate(e.month),
    kind: e.kind,
    half: e.half ?? null,
    vehicle_id: e.vehicleId ?? null,
    reason_code: e.reasonCode ?? "manual",
    reason: e.reason ?? "",
    details: e.details ?? {},
    actor_id: session.userId,
  }));
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_audit_month_events").insert(rows).select("id, created_at, details");
  if (error) {
    console.error("[fuel-month] journal insert:", error.code, error.message);
    return error.code === "42501" ? "refused" : "error";
  }
  // Меньше строк, чем просили, без ошибки — отказ RLS.
  if ((data?.length ?? 0) !== rows.length) {
    console.error("[fuel-month] journal insert: rows", data?.length ?? 0, "of", rows.length);
    return "refused";
  }
  written?.push(...((data ?? []) as WrittenMonthEvent[]));
  return "ok";
}

/**
 * Закрыт ли месяц сейчас: последнее из closed/reopened — `closed`. Одно лёгкое чтение журнала
 * под RLS сессии. Порядок — как у `fuel_month_reopen` (created_at, затем id). Ошибка чтения —
 * исключение: «не закрыт» по непрочитанному журналу пропустило бы событие «открыт снова».
 */
export async function isMonthClosedNow(session: OrgSessionContext, month: MonthKey): Promise<boolean> {
  const supabase = await createClient();
  const { data, error } = await supabase.from("fuel_audit_month_events").select("kind")
    .eq("organization_id", fuelOrgId(session)).eq("month", monthDate(month))
    .in("kind", ["closed", "reopened"])
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1);
  if (error) throw new Error(`fuel-month journal read: ${error.message}`);
  return data?.[0]?.kind === "closed";
}
