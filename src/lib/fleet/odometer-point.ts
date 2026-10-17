// Точка журнала пробега: один вход для всех путей, где человек или прибор
// называет километраж машины.
//
// Серверная (I/O), но НЕ "use server" — переиспользуется несколькими server
// actions (fleet.ts, inspection.ts, import.ts). Экспорт из файла "use server"
// стал бы публичным action-id без гарда; здесь функции зовут только изнутри уже
// проверенных экшенов.
//
// ПОЧЕМУ ЖУРНАЛ, А НЕ КОЛОНКА. `vehicles.current_odometer` — производная:
// триггер 157 (`vehicle_odometer_sync_current`) держит его равным максимуму
// ЖИВЫХ (неаннулированных) точек. Число, записанное мимо журнала, не видно ни в
// истории машины, ни в обходе одометра, ни в расчёте расхода — а первое же
// аннулирование любой точки этой машины заставит триггер пересчитать счётчик по
// живым точкам и молча сотрёт его.
import type { createClient } from "@/lib/supabase/server";

type Db = Awaited<ReturnType<typeof createClient>>;

/**
 * Источники из check-констрейнта таблицы (157). Новых без миграции не бывает.
 *
 * `monthly_round` — ИСТОРИЧЕСКИЙ: так помечены показания, снятые отдельным экраном
 * «Обход одометра» до 21.09. Экрана больше нет (показание снимают на обходе машины), и
 * новых строк с этим источником приложение не пишет; читать и подписывать их надо
 * по-прежнему — они лежат на проде и держат расход за прошлые месяцы.
 *
 * `repair` (247) — точка, которую пишут функции ремонтов (`repair_*`, база); `transfer` (237) —
 * точка передачи машины в связанную фирму. Оба пишет база, не `recordOdometerPoint`; тип
 * нужен, чтобы чтение журнала не считало их неизвестными.
 */
export type OdometerSource = "manual" | "telematics" | "handover" | "monthly_round" | "repair" | "transfer";

/**
 * Потолок показания. В схеме стоит только `odometer > 0` (169), и опечатка «123456789»
 * прошла бы: она НАВСЕГДА поднимает `current_odometer` (триггер 157 берёт максимум живых
 * точек), а починить это можно лишь аннулированием. Два миллиона километров развозной
 * фургон не проезжает — то же число стоит стражем импорта (`values.ts`).
 */
export const MAX_ODOMETER = 2_000_000;

/**
 * Стоит ли заводить точку по показанию из формы или файла.
 *
 * Ноль — это незаполненное поле, а не заводской пробег: в форме машины поле
 * подставляется нулём, и точка «0 км» сделала бы первым интервалом расхода весь
 * пробег машины — сотни литров на сотню километров в аудите топлива.
 *
 * `previous` — то, что уже стоит у машины: повторное сохранение карточки без
 * правки пробега не должно плодить точки. Две точки с одним числом в разные дни
 * дают интервал «ноль километров за неделю» — готовую находку на пустом месте.
 */
export function needsOdometerPoint(
  next: number | null | undefined,
  previous?: number | null,
): next is number {
  if (typeof next !== "number" || !Number.isFinite(next)) return false;
  if (next <= 0) return false;
  if (previous != null && Math.round(next) === previous) return false;
  return true;
}

/**
 * Пишет точку журнала. Возвращает `null` при успехе и текст ошибки иначе —
 * вызывающий сам решает, бросать (интерактивное действие) или складывать в
 * список ошибок строки (импорт).
 *
 * `.select("id")` обязателен: отказ RLS на insert — это ноль строк БЕЗ ошибки,
 * и без проверки результата экран сказал бы «сохранено» там, где не записалось
 * ничего.
 */
export async function insertOdometerPointWithId(
  supabase: Db,
  p: {
    orgId: string;
    vehicleId: string;
    odometer: number;
    /** Автор показания; `null` — прибор (телематика). */
    recordedBy: string | null;
    source?: OdometerSource;
    comment?: string;
    /**
     * Момент, К КОТОРОМУ относится показание, если это не «сейчас». Месячная
     * строка топлива описывает конец своего месяца, и точка с текущим моментом
     * приписала бы прошлые километры сегодняшнему дню — интервалы расхода
     * съехали бы у всех соседних месяцев разом.
     */
    recordedAt?: string;
  },
): Promise<{ error: string | null; id: string | null }> {
  // Потолок — здесь, на общем входе (M5, 27.09): форма машины, «Внести пробег» и
  // точка из обхода раньше проходили без него, и опечатка поднимала пробег навсегда.
  if (!Number.isFinite(p.odometer) || p.odometer > MAX_ODOMETER) return { error: "odoBadReading", id: null };
  const { data, error } = await supabase
    .from("vehicle_odometer_entries")
    .insert({
      organization_id: p.orgId,
      vehicle_id: p.vehicleId,
      odometer: Math.round(p.odometer),
      recorded_by: p.recordedBy,
      source: p.source ?? "manual",
      comment: p.comment ?? "",
      ...(p.recordedAt ? { recorded_at: p.recordedAt } : {}),
    })
    .select("id");
  if (error) return { error: error.message, id: null };
  if (!data?.length) return { error: "odometer_point_refused", id: null };
  return { error: null, id: (data[0] as { id: string }).id };
}

export async function insertOdometerPoint(
  supabase: Db,
  p: Parameters<typeof insertOdometerPointWithId>[1],
): Promise<string | null> {
  return (await insertOdometerPointWithId(supabase, p)).error;
}
