// Кто может поменять норму км для курьеров без тура (`saveFlexNorm`).
//
// То же правило, что у гарда действий «Туров» (`requireSchedulingAccess`): право
// «изменять» в «Планировании» или «Кадрах». `canEditModule` уже включает биллинг-гейт
// и общий вид «Все локации» (только чтение). По этому правилу карточка находки
// решает, писать ли «норму меняют в „Операции → Туры“»: подсказка тому, кто туры
// лишь смотрит, обещала бы то, чего права не дадут.
import { canEditModule } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";

export function canEditFlexNorm(session: SessionContext): boolean {
  return canEditModule(session, "scheduling") || canEditModule(session, "hr");
}
