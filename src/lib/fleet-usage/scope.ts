// src/lib/fleet-usage/scope.ts — область листа «Использование машин».
//
// Решение владельца 6 (07.10): любая локация, включая «Основную», — только её машины
// (по текущей локации; отметки едут с машиной). Прежнее «из головной — вся фирма»
// убрано; общий вид по депо — следующим шагом «Все локации» (сейчас /fleet/usage в
// общем режиме уводит на «Выбери локацию»). Пометка «локация = текущая локация
// машины» — у фирмы, где локаций больше одной: факт ФИРМЫ (firmHasManyLocations), не
// число членств человека.
import type { SessionContext } from "@/types/database";

export function usageScope(
  session: Pick<SessionContext, "organization">,
  firmHasManyLocations: boolean,
): { orgIds: string[]; multiDepot: boolean } {
  return { orgIds: [session.organization!.id], multiDepot: firmHasManyLocations };
}
