// src/lib/reports/headcount/scope.ts — подпись области «Численности по месяцам».
//
// Решение владельца 6 (07.10): любая локация, включая «Основную», считает только
// себя; вся фирма — только во «Все локации». Пометка «только эта локация» на листе и
// подсказка на экране выбора — у любой локации фирмы, где их больше одной. Фирма из
// одной локации — вся фирма, как раньше. «Локаций больше одной» — факт ФИРМЫ
// (firmHasManyLocations), не число членств человека: `session.depots` — только его. Звать «Все локации» в подсказке можно, только
// если пункт человеку доступен (scope.eligible), иначе подсказка вела бы в никуда.
import type { SessionContext } from "@/types/database";
import { isAllScope } from "@/lib/auth/scope";

export function headcountScope(
  session: Pick<SessionContext, "scope">,
  firmHasManyLocations: boolean,
): { depotNote: boolean; hintKey: string } {
  // `?.`: частичные сессии без scope — обычный режим.
  if (isAllScope(session as SessionContext)) return { depotNote: false, hintKey: "allLocHeadcountHint" };
  if (!firmHasManyLocations) return { depotNote: false, hintKey: "rptHeadcountHintCompany" };
  return { depotNote: true, hintKey: session.scope?.eligible ? "allLocHeadcountHintOne" : "rptHcNoteDepot" };
}
