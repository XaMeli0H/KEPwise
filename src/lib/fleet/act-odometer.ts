// src/lib/fleet/act-odometer.ts — исправленный пробег акта передачи (221).
//
// Акт подписан под тем числом, которое вписали, и не меняется — ни строка, ни PDF.
// Опечатку («1 111 395» вместо «111 395», KW BL 421, 05.10) исправляют на самом акте:
// в журнал пробега встаёт верная точка, ошибочная точка акта аннулируется с причиной,
// и обе связаны с актом через `handover_id`. Всё, что показывает пробег акта (история,
// «Передачи», досье машины и сотрудника), читает исправление отсюда и показывает
// «~~неверное~~ → верное» — иначе документ на десять лет говорил бы «акт · 1 111 395»
// рядом с карточкой на 111 395, и связать их было бы нечем.
import type { SupabaseClient } from "@supabase/supabase-js";
import { readAll } from "@/lib/supabase/paged";

export type ActOdometerFix = {
  /** Верное число; null — точку акта аннулировали без исправления (до 221, вручную). */
  correctKm: number | null;
  reason: string;
  /** Когда исправили (время аннулирования точки акта). */
  at: string;
  /** Кто исправил; null — правка базой (разовый запрос владельца). */
  byUserId: string | null;
};

export type ActOdometerRow = {
  handover_id: string | null;
  source: string;
  odometer: number;
  voided_at: string | null;
  voided_by: string | null;
  void_reason: string;
};

/**
 * Исправления по актам из точек журнала. Акт исправлен, когда его точка `handover`
 * аннулирована; верное число — живая точка `manual` с тем же актом. Живая точка акта
 * означает «исправления нет», даже если рядом лежит ручная — так не бывает при
 * правильном порядке действия, и показывать полуисправление хуже, чем ничего.
 */
export function actOdometerFixes(rows: ActOdometerRow[]): Map<string, ActOdometerFix> {
  const voided = new Map<string, ActOdometerRow>();
  const correct = new Map<string, number>();
  for (const r of rows) {
    if (!r.handover_id) continue;
    if (r.source === "handover" && r.voided_at) voided.set(r.handover_id, r);
    if (r.source === "manual" && !r.voided_at) correct.set(r.handover_id, r.odometer);
  }
  const fixes = new Map<string, ActOdometerFix>();
  for (const [handoverId, r] of voided) {
    fixes.set(handoverId, {
      correctKm: correct.get(handoverId) ?? null,
      reason: r.void_reason,
      at: r.voided_at as string,
      byUserId: r.voided_by,
    });
  }
  return fixes;
}

/**
 * Акты, которые можно исправить: у них есть ЖИВАЯ точка акта в журнале. У старых актов
 * без связи (бэкфилл 221 не нашёл пары) кнопки нет — она бы только отказывала.
 */
export function correctableActs(rows: ActOdometerRow[]): Set<string> {
  const out = new Set<string>();
  for (const r of rows) {
    if (r.handover_id && r.source === "handover" && !r.voided_at) out.add(r.handover_id);
  }
  return out;
}

const IDS_PER_REQUEST = 100;

/** Исправления для списка актов (см. `loadActOdometerState`). */
export async function loadActOdometerFixes(
  supabase: SupabaseClient,
  orgIds: string | string[],
  handoverIds: string[],
): Promise<Map<string, ActOdometerFix>> {
  return (await loadActOdometerState(supabase, orgIds, handoverIds)).fixes;
}

/**
 * Исправления и «можно исправить» для списка актов. Читает только точки этих актов (по
 * две на акт), но страницами — таблица растущая, и сторож неограниченных выборок прав.
 */
export async function loadActOdometerState(
  supabase: SupabaseClient,
  orgIds: string | string[],
  handoverIds: string[],
): Promise<{ fixes: Map<string, ActOdometerFix>; correctable: Set<string>; failed?: boolean }> {
  const empty = { fixes: new Map<string, ActOdometerFix>(), correctable: new Set<string>() };
  const ids = [...new Set(handoverIds)];
  if (!ids.length) return empty;
  const orgs = Array.isArray(orgIds) ? orgIds : [orgIds];
  const rows: ActOdometerRow[] = [];
  for (let i = 0; i < ids.length; i += IDS_PER_REQUEST) {
    const chunk = ids.slice(i, i + IDS_PER_REQUEST);
    const { data, error } = await readAll<ActOdometerRow>((from, to) =>
      supabase
        .from("vehicle_odometer_entries")
        .select("handover_id, source, odometer, voided_at, voided_by, void_reason")
        .in("organization_id", orgs)
        .in("handover_id", chunk)
        .order("recorded_at")
        .order("id")
        .range(from, to),
    );
    // Без исправлений список актов всё равно верен как документ — не роняем экран.
    if (error) {
      console.error("[act-odometer] fixes:", error.message);
      // `failed`: экран обходится без исправлений, а ФАЙЛ с недочитанными исправлениями
      // выглядел бы полным — выгрузка передач машин по этому флагу отказывает.
      return { ...empty, failed: true };
    }
    rows.push(...data);
  }
  return { fixes: actOdometerFixes(rows), correctable: correctableActs(rows) };
}

/**
 * Пробег акта строкой для мест, где зачеркнуть нечем (лента истории, досье):
 * «1 111 395 → 111 395». Число акта остаётся первым — это то, что подписано; стрелка
 * говорит, что оно исправлено. Без верного числа (аннулировали до 221) — число акта как
 * есть, пометку «исправлен» с причиной вызывающий ставит рядом.
 */
export function actKmText(
  actKm: number,
  fix: { correctKm: number | null } | null | undefined,
  fmt: (n: number) => string,
): string {
  if (fix?.correctKm == null) return fmt(actKm);
  return `${fmt(actKm)} → ${fmt(fix.correctKm)}`;
}
