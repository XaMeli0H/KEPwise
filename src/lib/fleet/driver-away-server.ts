// Кто из сотрудников сегодня отсутствует — для статуса машин в парке (05.10).
// Логика и причины решения — в driver-away.ts; здесь только чтение.
//
// Сотрудник фирмы — сервисным ключом ПОСЛЕ гарда страницы, только id, даты и вид
// отсутствия (QA 05.10, R2): карточку машины открывает и механик с одной «Мастерской»,
// а RLS отпусков и больничных пускает лишь «Автопарк», «Кадры» и «Планирование». Без
// этого механик видел «В работе», автопарк — «Свободна», на одной и той же машине.
// Наружу уходит только «в отпуске по …» или нейтральное «отсутствует» — причины
// больничного строка машины не называет (driver-away.ts).
//
// Платформенный аккаунт — пользовательским клиентом: больничные провайдеру закрыты
// самой базой (решение 038, ст. 9 DSGVO), и обходить это ключом нельзя. Экран парка
// для него говорит об этом пометкой (QA 05.10, R1). Отказ или обрыв чтения — пустая
// карта и строка в лог: машина покажется как раньше, список не падает.
import "server-only";

import { cache } from "react";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { driversAwayOn, type AwayLeaveRow, type AwaySickRow, type DriverAway } from "./driver-away";

export type AwayRows = {
  leaves: AwayLeaveRow[];
  sick: AwaySickRow[];
  /** Текст ошибки чтения или null. Список парка её глотает, график «Свободные по дням» — нет. */
  error: string | null;
};

/**
 * Отпуска и больничные, ещё не кончившиеся к `today`, — одна выборка на запрос
 * (cache): список парка и график «Свободные машины по дням» (05.10) читают одно и
 * то же, и «сейчас N» графика сходится со «Свободны сегодня» по построению.
 */
export const loadAwayRows = cache(async (
  orgId: string,
  today: string,
  /** true — платформенный аккаунт: читать как он сам, больничные база ему не отдаст. */
  asProvider: boolean,
): Promise<AwayRows> => {
  const supabase = asProvider ? await createClient() : createAdminClient();
  const [leaves, sick] = await Promise.all([
    readAll<AwayLeaveRow>((from, to) =>
      supabase
        .from("leaves")
        .select("employee_id, starts_on, ends_on, leave_type")
        .eq("organization_id", orgId)
        // Будущие периоды тоже: продление отдельной строкой (12–20.10 после 01–11.10)
        // продолжает подпись «по …» (QA 05.10, T2), а график смотрит на 14 дней вперёд.
        // Прошедшие не нужны.
        .gte("ends_on", today)
        .order("id")
        .range(from, to),
    ),
    readAll<AwaySickRow>((from, to) =>
      supabase
        .from("sick_leaves")
        .select("employee_id, starts_on, ends_on")
        .eq("organization_id", orgId)
        .or(`ends_on.is.null,ends_on.gte.${today}`)
        .order("id")
        .range(from, to),
    ),
  ]);
  const error = leaves.error ? `leaves: ${leaves.error.message}` : sick.error ? `sick leaves: ${sick.error.message}` : null;
  return { leaves: leaves.data, sick: sick.data, error };
});

export async function loadDriversAway(
  orgId: string,
  today: string,
  /** true — платформенный аккаунт: читать как он сам, больничные база ему не отдаст. */
  asProvider: boolean,
): Promise<Map<string, DriverAway>> {
  const { leaves, sick, error } = await loadAwayRows(orgId, today, asProvider);
  if (error) console.error("[fleet] drivers away,", error);
  return driversAwayOn(leaves, sick, today);
}
