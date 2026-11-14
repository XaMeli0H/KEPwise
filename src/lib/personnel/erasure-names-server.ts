// Стирание человека по ст. 17 DSGVO: его имя, записанное текстом у штрафа и у жалобы.
// Список мест и причина — `ERASURE_NAME_TEXTS` в `erasure.ts`.
//
// Служебный ключ. Вызывать только ПОСЛЕ гарда действия и сверки, что сотрудник — из
// организации вызывающего, и ДО удаления его строки. Фильтра по организации нет намеренно:
// id сотрудника глобально уникален, а штрафы и жалобы после переезда человека между
// локациями лежат не только в его нынешней.
import type { SupabaseClient } from "@supabase/supabase-js";
import { ERASURE_NAME_TEXTS } from "./erasure";

/**
 * Очищает имя текстом в строках этого человека. Возвращает текст ошибки или `null`.
 * Ноль затронутых строк законен: штрафов и жалоб у человека могло не быть.
 */
export async function eraseNameTextsOf(admin: SupabaseClient, employeeId: string): Promise<string | null> {
  for (const place of ERASURE_NAME_TEXTS) {
    const { error } = await admin
      .from(place.table)
      .update({ [place.column]: "" })
      .eq(place.link, employeeId)
      .neq(place.column, "")
      .select("id");
    if (error) return error.message;
  }
  return null;
}
