// src/lib/locations/move-history.ts — переезд между локациями в истории объекта.
//
// Зачем: переезд пишется в `audit_log` обеих локаций с самого начала (132), но на
// экранах его не было видно — история машины строится из событий статуса, история
// сотрудника из своих таблиц. На вопрос «почему у этих двадцати сменились номера
// в парке» ответить было нечем, хотя ответ лежал в базе (просьба владельца 23.09).
//
// Читаем `audit_log` ТЕКУЩЕЙ локации: запись о приезде лежит в ней, запись об
// отъезде — в прежней. Человек видит историю той локации, где объект сейчас, и
// это честно: «приехал оттуда-то» — как раз то, что он спрашивает.
import { createClient } from "@/lib/supabase/server";
import { readEntityEvents } from "@/lib/audit/entity-events";
import { logReadError } from "@/lib/auth/read-denied";
import { tFormat, t, type Locale } from "@/lib/i18n/messages";

export type MoveHistoryRow = {
  at: string;
  /** Откуда приехал: имя локации, если её видно этому человеку. */
  fromName: string | null;
  detail: string;
};

/**
 * Переезды объекта, как их показывает история. `payload` кладёт само действие
 * переезда (ответ функции базы), поэтому прежний номер парка и прежний табельный
 * достаём оттуда же — второго запроса не нужно.
 */
export async function getMoveHistory(
  orgId: string,
  entityType: "vehicle" | "employee",
  entityId: string,
  locale: Locale,
): Promise<MoveHistoryRow[]> {
  const supabase = await createClient();
  // Через функцию базы (197): сам `audit_log` с 28.09 читают только админы, а
  // историю переездов видит каждый, кому открыта карточка машины или сотрудника.
  const { data, error } = await readEntityEvents(
    supabase,
    orgId,
    { entityType, entityId, action: "moved_location" },
    50,
  );
  // История — подсказка, а не данные: не прочитали, значит молчим, но след в логе
  // (кроме ожидаемого отказа платформенному наблюдателю без сеанса поддержки).
  if (error) {
    await logReadError("[move-history]", error);
    return [];
  }

  const orgIds = new Set<string>();
  for (const row of data ?? []) {
    const p = (row.payload ?? {}) as Record<string, unknown>;
    if (typeof p.from === "string") orgIds.add(p.from);
  }
  const names = new Map<string, string>();
  if (orgIds.size) {
    // Имена локаций своей компании — политика организаций их и так открывает
    // члену; чужая не вернётся, и тогда покажем просто «переезд».
    const { data: orgs } = await supabase
      .from("organizations")
      .select("id, name, location_name")
      .in("id", [...orgIds]);
    for (const o of orgs ?? []) {
      names.set(o.id as string, ((o.location_name as string) || (o.name as string)) ?? "");
    }
  }

  return (data ?? []).map((row) => {
    const p = (row.payload ?? {}) as Record<string, unknown>;
    const parts: string[] = [];
    if (p.fleet_number_changed === true && typeof p.fleet_number_before === "string") {
      parts.push(
        tFormat(locale, "historyMovedFleetNumber", {
          before: p.fleet_number_before,
          after: typeof p.fleet_number === "string" ? p.fleet_number : "—",
        }),
      );
    }
    // Табельный номер: `employee_code_before` появился в 174. У переездов,
    // случившихся раньше, его нет — говорим только факт очистки.
    if (p.code_cleared === true) {
      parts.push(
        typeof p.employee_code_before === "string" && p.employee_code_before
          ? tFormat(locale, "historyMovedCodeCleared", { code: p.employee_code_before })
          : t(locale, "historyMovedCodeCleared").replace(/\s*\([^)]*\)\s*$/, ""),
      );
    }
    return {
      at: row.created_at as string,
      fromName: typeof p.from === "string" ? names.get(p.from) ?? null : null,
      detail: parts.join(" · "),
    };
  });
}
