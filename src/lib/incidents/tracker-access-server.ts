// Можно ли в «Месте ДТП» брать точку из трекера (владелец 30.09): право на
// KEPgeo, KEPgeo включён у фирмы платформой, подключение KEPgeo живое (не на
// паузе), не наблюдатель без режима поддержки (запрос к провайдеру идёт от имени
// фирмы). Действие проверит то же само (`firmContext`) — это только чтобы не
// рисовать кнопку, которая откажет. На карточке ДТП (`vehicleId`) — ещё и точка
// у машины: без неё действие ответит «у машины нет трекера» (QA 30.09, F8b).
import { hasModuleAccess } from "@/lib/auth/session";
import type { SessionContext } from "@/types/database";
import { createAdminClient } from "@/lib/supabase/admin";
import { canQueryProvider } from "@/lib/telematics/kepgeo-guard";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { trackerButtonVisible } from "./tracker-access";

export async function trackerPlaceEnabled(session: SessionContext, vehicleId?: string | null): Promise<boolean> {
  if (!session.organization) return false;
  const allowed = hasModuleAccess(session, "kepgeo") && canQueryProvider(session);
  if (!allowed) return false;
  const orgId = session.organization.id;
  const connOrgId = session.company?.id ?? orgId;
  // Сервисным ключом после проверки права — как в `firmContext`: политика
  // подключения — «Телематика: изменять», и держатель одного «KEPgeo» иначе
  // видел бы «нет подключения» при работающей связи. Узкие поля, одной волной.
  const admin = createAdminClient();
  const [flag, connRes, posRes] = await Promise.all([
    kepgeoEnabledFor(connOrgId),
    admin.from("telematics_connections").select("provider, enabled").eq("organization_id", connOrgId).maybeSingle(),
    vehicleId
      ? admin.from("vehicle_positions").select("vehicle_id").eq("organization_id", orgId).eq("vehicle_id", vehicleId).limit(1)
      : Promise.resolve(null),
  ]);
  const conn = connRes.data as { provider: string | null; enabled: boolean | null } | null;
  return trackerButtonVisible({
    allowed,
    flag,
    connection: conn ? { provider: conn.provider, enabled: Boolean(conn.enabled) } : null,
    vehicleHasPosition: posRes ? (posRes.data?.length ?? 0) > 0 : undefined,
  });
}
