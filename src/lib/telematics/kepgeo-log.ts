// Журнал команд KEPgeo (`kepgeo_command_log`, 183): закрытие строки и её
// показ. Чистая часть без `server-only` — проверяется тестом (/qa 26.09, T5).
//
// Строка пишется `pending` до вызова провайдера и закрывается исходом после.
// Две беды, которые здесь закрыты:
//  - закрытие не проверяло ошибку: отказ базы или триггера 183 оставлял строку
//    `pending` молча — ни в логах сервера, ни на экране;
//  - функцию, убитую лимитом времени (maxDuration 60 с), закрыть некому:
//    строка навсегда «выполняется». Экран журнала после PENDING_STALE_MS
//    говорит «исход неизвестен» — честнее, чем вечное «läuft».
import type { KepgeoCommandOutcome } from "@/types/database";

/** Дольше этого `pending` не живёт: сегмент ограничен 60 с, берём с большим запасом. */
export const PENDING_STALE_MS = 5 * 60_000;

/** Узкий клиент: ровно то, что нужно для закрытия строки (служебный ключ). */
export interface CommandLogClient {
  from(table: "kepgeo_command_log"): {
    update(values: { outcome: KepgeoCommandOutcome; message: string; finished_at: string }): {
      eq(col: "id", id: string): {
        select(cols: "id"): PromiseLike<{ data: { id: string }[] | null; error: { message: string } | null }>;
      };
    };
  };
}

/**
 * Закрыть строку журнала исходом. Не бросает: исход команды важнее исхода
 * журнала, и человек должен узнать, что реле поднялось. Но и не молчит:
 * ошибка базы или ноль обновлённых строк (строку уже закрыли, триггер 183
 * отказал) — в лог сервера. Возвращает, закрылась ли строка.
 */
export async function finishCommandLog(
  client: unknown,
  id: string,
  outcome: KepgeoCommandOutcome,
  message: string,
  now: Date = new Date(),
): Promise<boolean> {
  try {
    const { data, error } = await (client as CommandLogClient)
      .from("kepgeo_command_log")
      .update({ outcome, message: message.slice(0, 300), finished_at: now.toISOString() })
      .eq("id", id)
      .select("id");
    if (error) {
      console.error("[kepgeo journal] finish failed", id, outcome, error.message);
      return false;
    }
    if (!data || data.length === 0) {
      console.error("[kepgeo journal] finish updated 0 rows", id, outcome);
      return false;
    }
    return true;
  } catch (e) {
    console.error("[kepgeo journal] finish threw", id, outcome, e);
    return false;
  }
}

/** Исход строки для экрана: `pending` старше PENDING_STALE_MS — «неизвестно». */
export function journalOutcome(outcome: KepgeoCommandOutcome, requestedAt: string, now: Date): KepgeoCommandOutcome | "unknown" {
  if (outcome !== "pending") return outcome;
  const at = Date.parse(requestedAt);
  if (Number.isNaN(at)) return "unknown";
  return now.getTime() - at > PENDING_STALE_MS ? "unknown" : "pending";
}
