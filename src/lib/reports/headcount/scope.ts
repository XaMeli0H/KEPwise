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
import { depotLabel } from "@/lib/auth/active-org";

export function headcountScope(
  session: Pick<SessionContext, "scope">,
  firmHasManyLocations: boolean,
): { depotNote: boolean; hintKey: string } {
  // `?.`: частичные сессии без scope — обычный режим.
  if (isAllScope(session as SessionContext)) return { depotNote: false, hintKey: "allLocHeadcountHint" };
  if (!firmHasManyLocations) return { depotNote: false, hintKey: "rptHeadcountHintCompany" };
  // Общий вид человеку доступен: отдельным пунктом (без членства в головной) или самой
  // головной локацией (12.10) — подсказка называет тот путь, который у него есть.
  if (!session.scope?.eligible) return { depotNote: true, hintKey: "rptHcNoteDepot" };
  return { depotNote: true, hintKey: session.scope.pick === false ? "rptHcNoteDepotHead" : "allLocHeadcountHintOne" };
}

/**
 * Текст экрана выбора, когда считать нечего (/qa 08.10, E4): есть первая дата —
 * null (экран выбора); люди есть, а дат нет — «внеси даты в карточке»; людей нет
 * вовсе (пустая локация, у «Основной» весь штат в депо) — «пока нет сотрудников»,
 * а не совет вносить даты, которых некуда внести.
 */
export function headcountEmptyKey(firstStart: string | null, hasEmployees: boolean): string | null {
  if (firstStart) return null;
  return hasEmployees ? "rptHeadcountEmpty" : "rptHeadcountNoEmployees";
}

/**
 * «Все локации» — локации ЧЕЛОВЕКА с правом, а не обязательно вся фирма (/qa 08.10,
 * R3): лист называет, какие вошли (`allLocSheetLocations`), в порядке депо файла.
 * Одна локация — undefined: там своя пометка «только эта локация» (depotNote).
 */
export function headcountLocations(
  session: Pick<SessionContext, "scope" | "depots">,
  orgIds: readonly string[],
  headLabel: string,
): string[] | undefined {
  if (!isAllScope(session as SessionContext)) return undefined;
  const byId = new Map(session.depots.map((d) => [d.id, d]));
  return orgIds.flatMap((id) => {
    const d = byId.get(id);
    return d ? [depotLabel(d, headLabel)] : [];
  });
}
