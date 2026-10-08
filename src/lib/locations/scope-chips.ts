// Чипы-фильтр локаций в общем режиме «Все локации» (07.10).
//
// Над общим списком — «Все · <депо> …» с числом записей. Депо без машин или
// людей НЕ исчезает: чип с «0» говорит «там пусто», а пропавший чип читался бы
// как «локации нет» (спек, «Пустые и неудобные случаи»). Порядок — как у депо
// (головная первой). Депо без права на раздел сюда не передают: о них говорит
// строка «У тебя нет доступа к разделу в локации X» (scopeGaps).
//
// Без I/O: подписи и счёт приходят готовыми.
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";

export type ScopeChip = { id: string; label: string; n: number };

export function scopeChips(depots: DepotInfo[], counts: Map<string, number>, headLabel: string): ScopeChip[] {
  return depots.map((d) => ({ id: d.id, label: depotLabel(d, headLabel), n: counts.get(d.id) ?? 0 }));
}

/** Тег строки общего списка: по нему фильтруют чипы локаций (`?loc=`). */
export function locTag(orgId: string): string {
  return `loc:${orgId}`;
}
