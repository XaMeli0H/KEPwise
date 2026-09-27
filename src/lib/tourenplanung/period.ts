// src/lib/tourenplanung/period.ts — «кто вёл тур в этот день» за любое окно.
//
// Ответ уже есть внутри доски: замены, FLEX, отпуска, больничные, уволенные и
// стажёры учтены в `buildBoard`. Считать его заново ради аудита топлива значило
// бы развести правила по двум местам — здесь только окно дней, загрузка входов
// и обход доски (спек 2026-09-15-fuel-audit-design § 4.4, § 5.7).
import type { createClient } from "@/lib/supabase/server";
import type { VacationWeek } from "@/types/database";
import { buildBoard, driverOfTourOnDay } from "./board";
import { loadPeriod } from "./load";
import { addDays, weekday } from "./week";

type Db = Awaited<ReturnType<typeof createClient>>;

export interface TourDay {
  day: string;
  tourId: string;
  /** Кто вёл тур в этот день; `null` — дыра: никто не ехал. */
  employeeId: string | null;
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
  const board = buildBoard(input);

  const out: TourDay[] = [];
  for (const row of board.tours) {
    for (const day of days) {
      if (!row.tour.is_active && day > today) continue;
      out.push({ day, tourId: row.tour.id, employeeId: driverOfTourOnDay(board, row.tour.id, day) });
    }
  }
  return out;
}
