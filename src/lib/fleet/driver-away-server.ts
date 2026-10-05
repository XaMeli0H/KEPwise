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

import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { readAll } from "@/lib/supabase/paged";
import { driversAwayOn, type AwayLeaveRow, type AwaySickRow, type DriverAway } from "./driver-away";

export async function loadDriversAway(
  orgId: string,
  today: string,
  /** true — платформенный аккаунт: читать как он сам, больничные база ему не отдаст. */
  asProvider: boolean,
): Promise<Map<string, DriverAway>> {
  const supabase = asProvider ? await createClient() : createAdminClient();
  const [leaves, sick] = await Promise.all([
    readAll<AwayLeaveRow>((from, to) =>
      supabase
        .from("leaves")
        .select("employee_id, starts_on, ends_on, leave_type")
        .eq("organization_id", orgId)
        // Будущие периоды тоже: продление отдельной строкой (12–20.10 после 01–11.10)
        // продолжает подпись «по …» (QA 05.10, T2). Прошедшие не нужны.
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
  if (leaves.error) console.error("[fleet] drivers away, leaves:", leaves.error.message);
  if (sick.error) console.error("[fleet] drivers away, sick leaves:", sick.error.message);
  return driversAwayOn(leaves.data, sick.data, today);
}
