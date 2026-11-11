// src/lib/tourenplanung/period.ts — «кто вёл тур в этот день» за любое окно.
//
// Ответ уже есть внутри доски: замены, FLEX, отпуска, больничные, уволенные и
// стажёры учтены в `buildBoard`. Считать его заново ради аудита топлива значило
// бы развести правила по двум местам — здесь только окно дней, загрузка входов
// и обход доски (спек 2026-09-15-fuel-audit-design § 4.4, § 5.7).
//
// `loadPlanContext` читает строго: сбой чтения отпусков, больничных или листа
// курьеров — исключение, а не пустой список. Пустой список значил бы «людей в
// отпуске нет», и аудит записал бы норму километров в больной день; «плана нет»
// безопаснее, чем «норма есть» (спек km-plan-flex-norm, анти-цели).
import { readAll } from "@/lib/supabase/paged";
import type { createClient } from "@/lib/supabase/server";
import type { VacationWeek } from "@/types/database";
import { buildBoard, driverOfTourOnDay, isGone, type Board, type BoardEmployee, type BoardInput, type BoardLeave } from "./board";
import { loadPeriod } from "./load";
import { addDays, weekday } from "./week";

type Db = Awaited<ReturnType<typeof createClient>>;

export interface TourDay {
  day: string;
  tourId: string;
  /** Кто вёл тур в этот день; `null` — дыра: никто не ехал. */
  employeeId: string | null;
  /** Штатный водитель тура (`tours.assigned_employee_id`), если в этот день он в списке локации и не ушёл (`isGone`); иначе null. */
  stammId?: string | null;
}

/** Отметка листа курьеров, из-за которой курьер в этот день не работал по плану. */
export interface CourierMark {
  employeeId: string;
  day: string;
  kind: "frei" | "other_place";
}

/** Всё, что аудит топлива берёт с доски: дни туров, люди, отсутствия, отметки листа. */
export interface PlanContext {
  days: TourDay[];
  employees: BoardEmployee[];
  absences: BoardLeave[];
  marks: CourierMark[];
}

/** Окну в сутках ставим потолок в год: битая дата не должна крутить цикл вечно. */
const MAX_DAYS = 400;

/**
 * Дни окна, по которым вообще бывает план. Воскресений в плане нет никогда, а
 * суббота — только у компании с рабочей субботой (134): иначе Stammfahrer
 * «ездил» бы в выходной, и ожидаемый пробег вырос бы на пустом месте.
 */
export function planDays(from: string, to: string, week: VacationWeek = "mon_fri"): string[] {
  const lastDow = week === "mon_sat" ? 6 : 5;
  const out: string[] = [];
  for (let d = from; d <= to && out.length <= MAX_DAYS; d = addDays(d, 1)) {
    const dow = weekday(d);
    if (dow >= 1 && dow <= lastDow) out.push(d);
  }
  return out;
}

/**
 * Дни периода с эффективным водителем каждого тура — по одной загрузке на
 * таблицу, а не по запросу на день.
 *
 * Архивные туры входят, пока речь о прошедших днях (решение 51): закрытый
 * заказчиком тур не должен стирать историю находок. На будущие дни их нет — по
 * закрытому туру никто не поедет.
 */
export async function loadTourDays(
  supabase: Db,
  orgId: string,
  from: string,
  to: string,
  today: string,
  week: VacationWeek = "mon_fri",
  tz?: string | null,
): Promise<TourDay[]> {
  const days = planDays(from, to, week);
  if (!days.length) return [];
  const { input } = await loadPeriod(supabase, orgId, days, today, { includeArchived: from <= today, tz });
  return boardTourDays(buildBoard(input), input, days, today);
}

/** Обход доски: один и тот же отбор дней и архивных туров для `loadTourDays` и `loadPlanContext`. */
function boardTourDays(board: Board, input: BoardInput, days: string[], today: string): TourDay[] {
  const byId = new Map(input.employees.map((e) => [e.id, e]));
  const out: TourDay[] = [];
  for (const row of board.tours) {
    const stamm = row.tour.assigned_employee_id ? byId.get(row.tour.assigned_employee_id) : undefined;
    for (const day of days) {
      if (!row.tour.is_active && day > today) continue;
      out.push({
        day,
        tourId: row.tour.id,
        employeeId: driverOfTourOnDay(board, row.tour.id, day),
        stammId: stamm && !isGone(stamm, day, input.tz) ? stamm.id : null,
      });
    }
  }
  return out;
}

/**
 * Дни туров плюс люди, отсутствия и отметки листа курьеров за окно — вход
 * нормы километров. Читает строго (см. шапку): любой сбой — исключение.
 */
export async function loadPlanContext(
  supabase: Db,
  orgId: string,
  from: string,
  to: string,
  today: string,
  week: VacationWeek = "mon_fri",
  tz?: string | null,
): Promise<PlanContext> {
  const days = planDays(from, to, week);
  if (!days.length) return { days: [], employees: [], absences: [], marks: [] };
  const [{ input }, sheet] = await Promise.all([
    loadPeriod(supabase, orgId, days, today, { includeArchived: from <= today, tz, strict: true }),
    readAll<{ employee_id: string; plan_date: string; kind: CourierMark["kind"] }>((a, b) =>
      supabase
        .from("courier_day_entries")
        .select("employee_id, plan_date, kind")
        .eq("organization_id", orgId)
        .is("removed_at", null)
        .in("kind", ["frei", "other_place"])
        .gte("plan_date", days[0])
        .lte("plan_date", days[days.length - 1])
        .order("plan_date")
        .order("id")
        .range(a, b),
    ),
  ]);
  if (sheet.error) throw new Error(`tourenplanung courier_day_entries: ${sheet.error.message}`);
  return {
    days: boardTourDays(buildBoard(input), input, days, today),
    employees: input.employees,
    absences: input.absences,
    marks: sheet.data.map((r) => ({ employeeId: r.employee_id, day: r.plan_date, kind: r.kind })),
  };
}

/** Контексты нескольких локаций компании в один: люди без повторов по `id` (первый побеждает). */
export function mergePlanContexts(parts: readonly PlanContext[]): PlanContext {
  const employees = new Map<string, BoardEmployee>();
  for (const p of parts) for (const e of p.employees) if (!employees.has(e.id)) employees.set(e.id, e);
  return {
    days: parts.flatMap((p) => p.days),
    employees: [...employees.values()],
    absences: parts.flatMap((p) => p.absences),
    marks: parts.flatMap((p) => p.marks),
  };
}
