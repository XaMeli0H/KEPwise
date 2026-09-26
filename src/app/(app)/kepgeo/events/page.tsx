import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale } from "@/lib/i18n/messages";
import { isEventsRange } from "@/lib/telematics/kepgeo-events";
import { canQueryProvider, scopePositions } from "@/lib/telematics/kepgeo-guard";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { EventsScreen } from "@/components/kepgeo/events-screen";

// Лента событий KEPgeo (спек 2026-09-26, этап 4): что сообщили трекеры за
// сутки или неделю — связь, движение, зажигание, зоны, тревоги. Гард — как у
// карты: право «KEPgeo» (просмотр) и флаг платформы; сами события идут с
// провайдера через server action, страница отдаёт только список машин для
// фильтра — из поля зрения (стыки 26.09: компания — машины всех своих
// организаций, депо — только свои; то же правило у отчётов и зон).

// Чтение ленты у провайдера может тянуться дольше обычного лимита сегмента.
export const maxDuration = 60;

export default async function KepgeoEventsPage({
  searchParams,
}: {
  searchParams: Promise<{ vehicle?: string; range?: string }>;
}) {
  const [sp, session] = await Promise.all([searchParams, getSessionContext()]);
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "kepgeo")) redirect(homePath(session));

  const orgId = session.organization.id;
  const connOrgId = session.company?.id ?? orgId;
  if (!(await kepgeoEnabledFor(connOrgId))) {
    const home = homePath(session);
    redirect(home === "/kepgeo" ? "/tools" : home);
  }

  // Машины для фильтра — точки поля зрения (после гарда — сервисным ключом,
  // как читает их и лист). Номер пустой у точки не бывает (183).
  const vehicles = (await scopePositions(orgId, connOrgId)).map((r) => ({ id: r.external_id, plate: r.plate || r.external_id }));
  const vehicle = typeof sp.vehicle === "string" && vehicles.some((v) => v.id === sp.vehicle) ? sp.vehicle : null;

  return (
    <EventsScreen
      locale={resolveLocale(session.profile?.locale)}
      timezone={session.organization.timezone}
      vehicles={vehicles}
      initialVehicle={vehicle}
      initialRange={isEventsRange(sp.range) ? sp.range : "24h"}
      // Наблюдатель без сессии поддержки ленту у провайдера не читает (R1).
      canRead={canQueryProvider(session)}
    />
  );
}
