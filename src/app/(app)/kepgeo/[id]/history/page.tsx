import { notFound, redirect } from "next/navigation";
import { canEditModule, getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale } from "@/lib/i18n/messages";
import { kepgeoEnabledFor, readKepgeoMap, readKepgeoStatus } from "@/lib/telematics/positions-query";
import { canQueryProvider } from "@/lib/telematics/kepgeo-guard";
import { HistoryScreen } from "@/components/kepgeo/history-screen";

// История машины KEPgeo (спек 2026-09-26 § 4/§ 7, этап 3): `[id]` — `veh_N`
// провайдера (external_id точки), не id машины парка: у точки без машины в
// парке история тоже есть. Гард как у карты: право «KEPgeo» + флаг платформы;
// сами данные — живой запрос к `/v1` из клиентского экрана (в базе не храним).

// Чтение истории ждёт провайдера до 30 с (таймаут действия): лимит сегмента
// должен быть больше, иначе Vercel оборвёт action раньше ответа.
export const maxDuration = 60;

export default async function KepgeoHistoryPage({ params }: { params: Promise<{ id: string }> }) {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "kepgeo")) redirect(homePath(session));

  const { id } = await params;
  if (!id || id.length > 64) notFound();

  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  const connOrgId = session.company?.id ?? orgId;
  // Сырой текст провайдера — как на карте: «Телематика: изменять» + пишущая подписка (R2).
  const isEditor = canEditModule(session, "telematics");

  // Фирму KEPgeo не включила платформа (180) — раздела нет, даже с правом
  // (та же петля-страховка, что у карты).
  if (!(await kepgeoEnabledFor(connOrgId))) {
    const home = homePath(session);
    redirect(home === "/kepgeo" ? "/tools" : home);
  }

  const [status, map] = await Promise.all([readKepgeoStatus(connOrgId, isEditor), readKepgeoMap(orgId)]);
  // Машина — из точек АКТИВНОЙ организации: депо видит историю своих машин.
  const p = map.points.find((x) => x.externalId === id) ?? null;

  return (
    <HistoryScreen
      locale={locale}
      timezone={session.organization.timezone}
      externalId={id}
      vehicle={
        p
          ? {
              plate: p.plate,
              fleetNumber: p.fleetNumber,
              driverName: p.driverName,
              vehicleId: p.unmatched ? null : p.vehicleId,
              lat: p.lat,
              lon: p.lon,
              at: p.at,
              lastUpdateAt: p.telemetry.lastUpdateAt,
              online: p.telemetry.online,
            }
          : null
      }
      connected={status.connected}
      today={todayIn(session.organization.timezone)}
      canOpenVehicle={hasModuleAccess(session, "fleet") || hasModuleAccess(session, "maintenance")}
      // Наблюдатель без сессии поддержки историю у провайдера не запрашивает (R1).
      canRead={canQueryProvider(session)}
    />
  );
}
