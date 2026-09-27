// src/lib/cards/journal-date.ts — дата системной записи журнала передач карты.
//
// Правило «передача не раньше последней записи журнала этой карты» (189, `handoverBeforeLast`)
// жило только в мастере передачи. Остальные пути пишут строку датой «сегодня» сами: увольнение
// (release-server), смена держателя файлом импорта и его откатом, переезд сотрудника, смена
// статуса карты. Выдачу же могли датировать завтрашним днём (допуск пояса в мастере) — и
// системный возврат «сегодня» встал бы в ленту ПЕРЕД ней: резолвер заправок навсегда считал бы
// держателем того, у кого карты уже нет. С 195 такую строку отвергает и триггер базы, поэтому
// системные пути берут max(сегодня, дата последней записи) — возврат проходит, порядок цел.
import type { SupabaseClient } from "@supabase/supabase-js";

/** Самая ранняя допустимая дата системной записи: сегодня, но не раньше последней записи. */
export function journalDateFloor(today: string, lastOn: string | null | undefined): string {
  return lastOn && lastOn > today ? lastOn : today;
}

/**
 * Дата системной записи журнала карты: max(today, последняя запись). Отказ чтения — `today`:
 * запись всё равно пройдёт через триггер 195, и если дата окажется раньше последней, база
 * откажет кодом `handover_before_last`, а вызывающий вернёт держателя, как при любом провале
 * журнала.
 */
export async function systemHandoverDate(
  db: Pick<SupabaseClient, "from">,
  orgId: string,
  cardId: string,
  today: string,
): Promise<string> {
  const { data, error } = await db
    .from("fuel_card_handovers")
    .select("occurred_on")
    .eq("organization_id", orgId)
    .eq("card_id", cardId)
    // Отменённая запись (198) границей не служит — как и в триггере порядка дат.
    .is("voided_at", null)
    .order("occurred_on", { ascending: false })
    .limit(1)
    .maybeSingle();
  if (error) {
    console.error("[cards] last handover read:", error.message);
    return today;
  }
  return journalDateFloor(today, (data?.occurred_on as string | undefined) ?? null);
}
