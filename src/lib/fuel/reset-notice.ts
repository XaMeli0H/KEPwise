// src/lib/fuel/reset-notice.ts — «данные обнулены», чтобы пустой раздел не выглядел поломкой.
//
// Обнуление топлива делает провайдер из кабинета, а наутро в раздел заходит
// бухгалтер фирмы. Без этой строки он видит обычное пустое состояние «заправок
// нет» — неотличимое от «ещё не грузили» — и идёт искать, что сломалось.
// Событие пишет `resetFuelData`: `audit_log` читает любой член фирмы (116).
//
// Показываем 30 дней: дальше это уже не новость, а к тому времени тестировщик
// успел залить файлы заново.
import { createClient } from "@/lib/supabase/server";

export const FUEL_RESET_NOTICE_DAYS = 30;

/** ISO последнего обнуления, если оно было недавно; иначе null. */
export async function getFuelResetNotice(orgId: string, now = new Date()): Promise<string | null> {
  const supabase = await createClient();
  const { data, error } = await supabase
    .from("audit_log")
    .select("created_at")
    .eq("organization_id", orgId)
    .eq("entity_type", "fuel")
    .eq("action", "fuel_reset")
    .order("created_at", { ascending: false })
    .limit(1)
    .maybeSingle();
  // Плашка — подсказка, а не данные: не прочитали, значит молчим, но в логе след.
  if (error) {
    console.error("[fuel/reset-notice]", error.message);
    return null;
  }
  const iso = (data?.created_at as string | null) ?? null;
  if (!iso) return null;
  return isRecentReset(iso, now) ? iso : null;
}

/** Отдельно от запроса — чтобы граница 30 дней проверялась тестом без базы. */
export function isRecentReset(iso: string, now = new Date()): boolean {
  const at = new Date(iso).getTime();
  if (Number.isNaN(at)) return false;
  return now.getTime() - at <= FUEL_RESET_NOTICE_DAYS * 24 * 60 * 60 * 1000;
}
