// src/lib/scheduling/week-workdays.ts — рабочие дни недели для блока «Кто отсутствует
// на этой / следующей неделе» в «Отпусках».
//
// До 27.09 блок считал все семь дней: отпуск пн–вс показывался как «7 дн.», хотя из
// отпуска списано 5 (ночной QA, OPS L17). Считаем теми же правилами, что остаток
// отпуска (`workdaysInclusive`): воскресенье никогда, суббота — только у фирм с
// `mon_sat`, праздники земли — нет.
import type { VacationWeek } from "@/types/database";

export function weekWorkdays(
  mondayIso: string,
  week: VacationWeek = "mon_fri",
  holidays?: ReadonlySet<string> | ReadonlyMap<string, unknown>,
): string[] {
  const start = Date.parse(`${mondayIso}T00:00:00Z`);
  if (Number.isNaN(start)) return [];
  const out: string[] = [];
  for (let i = 0; i < 7; i++) {
    const d = new Date(start + i * 86_400_000);
    const dow = d.getUTCDay();
    if (dow === 0) continue;
    if (dow === 6 && week !== "mon_sat") continue;
    const iso = d.toISOString().slice(0, 10);
    if (holidays?.has(iso)) continue;
    out.push(iso);
  }
  return out;
}
