import { redirect } from "next/navigation";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, hasModuleEditRight } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale } from "@/lib/i18n/messages";
import { errorCode } from "@/lib/i18n/action-errors";
import { listZones } from "@/lib/actions/kepgeo-zones";
import { canQueryProvider, isDepotScope, scopePositions } from "@/lib/telematics/kepgeo-guard";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import type { KepgeoZone } from "@/lib/telematics/kepgeo-zones";
import { ZonesScreen } from "@/components/kepgeo/zones-screen";

// Зоны KEPgeo (спек 2026-09-26, § 4 «Зоны», этап 5). Гард — как у карты:
// право «KEPgeo» (просмотр — список и круги на карте, «изменять» — создание,
// правка, удаление, привязка машин), флаг платформы (180), подключение у
// компании. Зоны читаются у провайдера при открытии; отказ (ключ, комната,
// лимит) — словами на экране, карта с машинами остаётся.
//
// Поле зрения — одно правило с событиями и отчётами (стыки 26.09): компания
// видит и привязывает машины всех своих организаций, депо зоны только смотрит
// и видит в них свои машины (запись из депо action отклоняет словами).

// Запись зоны ждёт провайдера до 15 с; лимит сегмента с запасом, как у /kepgeo.
export const maxDuration = 60;

export default async function KepgeoZonesPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "kepgeo")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const connOrgId = session.company?.id ?? orgId;
  if (!(await kepgeoEnabledFor(connOrgId))) {
    const home = homePath(session);
    redirect(home === "/kepgeo" ? "/tools" : home);
  }

  // Наблюдатель платформы без сессии поддержки список у провайдера не читает
  // (тратит окно `read` фирмы): экран покажет отказ словами, не пустой список.
  const canRead = canQueryProvider(session);
  const depot = isDepotScope(orgId, connOrgId);
  const [points, zonesOrError] = await Promise.all([
    // Точки поля зрения — сервисным ключом после гарда страницы: у компании
    // это машины и её депо, а RLS точек пускает только в свою организацию.
    scopePositions(orgId, connOrgId),
    canRead
      ? listZones().then(
          (zones): { zones: KepgeoZone[]; error: null } => ({ zones, error: null }),
          (e: unknown): { zones: KepgeoZone[]; error: string } => ({ zones: [], error: errorCode(e) ?? "kgErrProvider" }),
        )
      : Promise.resolve({ zones: [] as KepgeoZone[], error: "kgObserverSupportOnly" as string | null }),
  ]);

  return (
    <ZonesScreen
      locale={locale}
      zones={zonesOrError.zones}
      loadError={zonesOrError.error}
      vehicles={points.map((p) => ({ externalId: p.external_id, plate: p.plate || p.external_id, lat: p.lat, lon: p.lon }))}
      hasEditRight={hasModuleEditRight(session, "kepgeo")}
      canEdit={canEditModule(session, "kepgeo") && canRead && !depot}
      depot={depot}
      readOnly={!canWrite(session)}
    />
  );
}
