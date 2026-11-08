// src/lib/tourenplanung/load.ts — входы доски за неделю одной волной.
//
// Страница и выгрузка в Excel читают одно и то же: туры (активные, а для
// записей прошлых недель — и архивные), водителей, машины, отпуска и
// больничные, пересекающие неделю, записи плана. Растущие таблицы — через
// readAll (PostgREST режет на тысяче молча).
import { readAll } from "@/lib/supabase/paged";
import type { createClient } from "@/lib/supabase/server";
import type { TourPlanEntry } from "@/types/database";
import { addDays } from "./week";
import type { BoardInput, BoardLeave, BoardTour } from "./board";

type Db = Awaited<ReturnType<typeof createClient>>;

export interface WeekData {
  input: BoardInput;
  /** Живые записи за три дня до недели — подсказка «вчера ездил …» у flex-тура. */
  earlier: TourPlanEntry[];
}

export interface LoadOptions {
  /**
   * Брать и архивные туры (`is_active = false`). Неделе на экране — не нужно:
   * доска показала бы закрытые туры пустыми строками. Прошедшим дням аудита —
   * нужно (решение 51): архив тура, закрытого заказчиком, иначе стирал бы
   * историю находок — перепробег в июне был, а правило его больше не видит.
   */
  includeArchived?: boolean;
  /** Пояс фирмы — в `BoardInput.tz` (день архивации сотрудника, T5). */
  tz?: string | null;
  /**
   * Сбой любого чтения — исключение с именем чтения, а не пустой список. Нужен
   * листу курьеров: без больничных больной день считается обычным, и его заметка
   * («krank bis Fr») уезжает в файл заказчику. По умолчанию выключен — доска и
   * аудит топлива читают как раньше, их поведение эта опция не меняет.
   */
  strict?: boolean;
}

/** Неделя доски: активные туры плюс архивные с живыми записями. Поведение не менялось. */
export async function loadWeek(
  supabase: Db,
  orgId: string,
  days: string[],
  today: string,
  tz?: string | null,
): Promise<WeekData> {
  return loadPeriod(supabase, orgId, days, today, { tz });
}

/** Те же входы за любое окно дней — не только за неделю (аудит топлива берёт полмесяца). */
export async function loadPeriod(
  supabase: Db,
  orgId: string,
  days: string[],
  today: string,
  opts: LoadOptions = {},
): Promise<WeekData> {
  const first = days[0];
  const last = days[days.length - 1];
  const from = addDays(first, -3);
  const [tours, employees, vehicles, leaves, sick, entries] = await Promise.all([
    // Туров у фирмы десятки, но выборка всё равно постраничная: окно аудита
    // шире недели, а потолок PostgREST в тысячу строк молчит (сторож
    // `qa/unbounded-select.test.ts` требует этого от растущих таблиц).
    readAll((a, b) => {
      const q = supabase
        .from("tours")
        .select("id, tour_number, zone, is_active, assigned_employee_id")
        .eq("organization_id", orgId);
      return (opts.includeArchived ? q : q.eq("is_active", true)).order("tour_number").order("id").range(a, b);
    }),
    readAll((a, b) =>
      supabase
        .from("employees")
        .select("id, full_name, is_driver, is_flex, employed_since, internship_started_on, employed_until, archived_at")
        .eq("organization_id", orgId)
        .order("full_name")
        .order("id")
        .range(a, b),
    ),
    readAll((a, b) =>
      supabase
        .from("vehicles")
        .select("id, plate_number, assigned_employee_id, tour_id")
        .eq("organization_id", orgId)
        .eq("is_archived", false)
        .order("plate_number")
        .order("id")
        .range(a, b),
    ),
    readAll((a, b) =>
      supabase
        .from("leaves")
        .select("employee_id, starts_on, ends_on, leave_type")
        .eq("organization_id", orgId)
        .lte("starts_on", last)
        .gte("ends_on", first)
        .order("starts_on")
        .order("id")
        .range(a, b),
    ),
    readAll((a, b) =>
      supabase
        .from("sick_leaves")
        .select("employee_id, starts_on, ends_on")
        .eq("organization_id", orgId)
        .lte("starts_on", last)
        .or(`ends_on.is.null,ends_on.gte.${first}`)
        .order("starts_on")
        .order("id")
        .range(a, b),
    ),
    readAll((a, b) =>
      supabase
        .from("tour_plan_entries")
        // Без created_by/removed_by: записи уезжают в клиентский payload, а id аккаунтов коллег там ни к чему.
        .select("id, organization_id, plan_date, tour_id, employee_id, kind, with_employee_id, removed_at")
        .eq("organization_id", orgId)
        .is("removed_at", null)
        .gte("plan_date", from)
        .lte("plan_date", last)
        .order("plan_date")
        .order("id")
        .range(a, b),
    ),
  ]);

  if (opts.strict) {
    const reads = { tours, employees, vehicles, leaves, sick_leaves: sick, tour_plan_entries: entries };
    for (const [name, read] of Object.entries(reads)) {
      if (read.error) throw new Error(`tourenplanung ${name}: ${read.error.message}`);
    }
  }

  const allEntries = (entries.data ?? []) as TourPlanEntry[];
  const weekEntries = allEntries.filter((e) => e.plan_date >= first);
  const earlier = allEntries.filter((e) => e.plan_date < first);

  // Архивные туры с живыми записями на эту неделю — чтобы прошлое не пропадало.
  let tourRows = ((tours.data ?? []) as BoardTour[]).slice();
  const known = new Set(tourRows.map((t) => t.id));
  const missing = [...new Set(weekEntries.map((e) => e.tour_id).filter((id): id is string => Boolean(id) && !known.has(id as string)))];
  if (missing.length) {
    const { data: archived, error: archivedError } = await supabase
      .from("tours")
      .select("id, tour_number, zone, is_active, assigned_employee_id")
      .eq("organization_id", orgId)
      .in("id", missing);
    if (opts.strict && archivedError) throw new Error(`tourenplanung archived tours: ${archivedError.message}`);
    tourRows = tourRows.concat((archived ?? []) as BoardTour[]);
  }

  const absences: BoardLeave[] = [
    ...((leaves.data ?? []) as { employee_id: string; starts_on: string; ends_on: string; leave_type: string }[]).map(
      (l): BoardLeave => ({
        employee_id: l.employee_id,
        starts_on: l.starts_on,
        ends_on: l.ends_on,
        reason: l.leave_type === "vacation" || l.leave_type === "unpaid" || l.leave_type === "parental" ? l.leave_type : "other",
      }),
    ),
    ...((sick.data ?? []) as { employee_id: string; starts_on: string; ends_on: string | null }[]).map((s) => ({
      employee_id: s.employee_id,
      starts_on: s.starts_on,
      ends_on: s.ends_on,
      reason: "sick" as const,
    })),
  ];

  return {
    input: {
      days,
      today,
      tours: tourRows,
      employees: (employees.data ?? []) as BoardInput["employees"],
      vehicles: (vehicles.data ?? []) as BoardInput["vehicles"],
      absences,
      entries: weekEntries,
      tz: opts.tz ?? null,
    },
    earlier,
  };
}
