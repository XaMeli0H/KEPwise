// Можно ли в «Месте ДТП» брать точку из трекера (владелец 30.09): право на
// KEPgeo, KEPgeo включён у фирмы платформой, не наблюдатель без режима
// поддержки (запрос к провайдеру идёт от имени фирмы). Действие проверит то
// же само — это только чтобы не рисовать кнопку, которая откажет.
import { hasModuleAccess } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import { canQueryProvider } from "@/lib/telematics/kepgeo-guard";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";

export async function trackerPlaceEnabled(session: SessionContext): Promise<boolean> {
  if (!session.organization || !hasModuleAccess(session, "kepgeo") || !canQueryProvider(session)) return false;
  return kepgeoEnabledFor(session.company?.id ?? session.organization.id);
}
