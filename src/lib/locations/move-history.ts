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
    // Смену номера парка (fleet_number_changed в payload) в истории больше не показываем
    // (решение владельца 23.10): номер служебный, людям его не называем.
    const parts: string[] = [];
    // Табельный номер: `employee_code_before` появился в 174. У переездов,
    // случившихся раньше, его нет — говорим только факт очистки.
    if (p.code_cleared === true) {
      parts.push(
        typeof p.employee_code_before === "string" && p.employee_code_before
          ? tFormat(locale, "historyMovedCodeCleared", { code: p.employee_code_before })
          : t(locale, "historyMovedCodeCleared").replace(/\s*\([^)]*\)\s*$/, ""),
      );
    }
    // 291: машина, уехавшая вместе с водителем, — «вместе с <имя>».
    if (entityType === "vehicle" && typeof p.with_employee_name === "string" && p.with_employee_name) {
      parts.push(tFormat(locale, "historyMovedWithDriver", { name: p.with_employee_name }));
    }
    if (entityType === "employee") {
      if (Array.isArray(p.vehicles_moved)) {
        // 291 (№521): машины поехали с ним — называем их.
        const plates = (p.vehicles_moved as { plate?: unknown }[])
          .map((v) => (typeof v.plate === "string" ? v.plate : ""))
          .filter(Boolean);
        if (plates.length) parts.push(tFormat(locale, "historyMovedWithVehicles", { plates: plates.join(", ") }));
      } else if (typeof p.vehicles_unassigned === "number" && p.vehicles_unassigned > 0) {
        // Перевод до 291 (№523): машину он снимал молча, без акта возврата — говорим это
        // прямо, иначе в истории машины разрыв между двумя «Выдана» ничем не объяснён.
        parts.push(t(locale, "historyMovedVehicleNoAct"));
      }
    }
    return {
      at: row.created_at as string,
      fromName: typeof p.from === "string" ? names.get(p.from) ?? null : null,
      detail: parts.join(" · "),
    };
  });
}

/** Перевод водителя (запись `moved_location` сотрудника): когда и куда. */
export type DriverMove = { employeeId: string; at: string; to: string | null };

/**
 * Закрепления машины, которые снял перевод водителя до 291 (№523): закрыто не дальше
 * минуты от записи о переводе, и акта возврата от этого водителя в ту же минуту нет.
 * Иначе строки про машину нет — лучше промолчать, чем приписать перевод чужому концу.
 */
export function movedAwayWithoutAct(
  assignments: { employee_id: string | null; released_at: string | null }[],
  moves: DriverMove[],
  acts: { from_employee_id: string | null; submitted_at: string | null }[],
): { employeeId: string; at: string; to: string | null }[] {
  const MINUTE = 60_000;
  const near = (a: string, b: string) => Math.abs(new Date(a).getTime() - new Date(b).getTime()) <= MINUTE;
  const out: { employeeId: string; at: string; to: string | null }[] = [];
  for (const a of assignments) {
    if (!a.employee_id || !a.released_at) continue;
    const move = moves.find((m) => m.employeeId === a.employee_id && near(m.at, a.released_at as string));
    if (!move) continue;
    const act = acts.some(
      (h) => h.from_employee_id === a.employee_id && h.submitted_at && near(h.submitted_at, a.released_at as string),
    );
    if (act) continue;
    out.push({ employeeId: a.employee_id, at: a.released_at, to: move.to });
  }
  return out;
}

/**
 * Переводы водителей, снявшие машину без акта (№523), — для истории машины. Читаем записи
 * `moved_location` сотрудников из журнала локации машины: перевод пишется в обе локации, а
 * машина до 291 оставалась в прежней.
 */
export async function getDriversMovedAway(
  orgId: string,
  assignments: { employee_id: string | null; released_at: string | null }[],
  acts: { from_employee_id: string | null; submitted_at: string | null }[],
): Promise<{ employeeId: string; at: string; toName: string | null }[]> {
  const released = [...new Set(assignments.filter((a) => a.released_at && a.employee_id).map((a) => a.employee_id as string))];
  if (!released.length) return [];
  const supabase = await createClient();
  const moves: DriverMove[] = [];
  // Водителей у одной машины — единицы, запрос на каждого дешевле общей выборки журнала.
  for (const employeeId of released.slice(0, 20)) {
    const { data, error } = await readEntityEvents(supabase, orgId, { entityType: "employee", entityId: employeeId, action: "moved_location" }, 20);
    if (error) {
      await logReadError("[move-history] drivers moved away", error);
      return [];
    }
    for (const row of data ?? []) {
      const p = (row.payload ?? {}) as Record<string, unknown>;
      // После 291 машина едет с водителем — такой перевод закрепление не снимает.
      if (Array.isArray(p.vehicles_moved)) continue;
      moves.push({ employeeId, at: row.created_at as string, to: typeof p.to === "string" ? p.to : null });
    }
  }
  const found = movedAwayWithoutAct(assignments, moves, acts);
  if (!found.length) return [];
  const toIds = [...new Set(found.map((f) => f.to).filter(Boolean))] as string[];
  const names = new Map<string, string>();
  if (toIds.length) {
    const { data: orgs } = await supabase.from("organizations").select("id, name, location_name").in("id", toIds);
    for (const o of orgs ?? []) names.set(o.id as string, ((o.location_name as string) || (o.name as string)) ?? "");
  }
  return found.map((f) => ({ employeeId: f.employeeId, at: f.at, toName: f.to ? names.get(f.to) ?? null : null }));
}
