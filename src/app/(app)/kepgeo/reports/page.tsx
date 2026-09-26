import { redirect } from "next/navigation";
import { getSessionContext, hasModuleAccess } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale } from "@/lib/i18n/messages";
import { kepgeoEnabledFor } from "@/lib/telematics/positions-query";
import { canQueryProvider } from "@/lib/telematics/kepgeo-guard";
import { ReportsScreen } from "@/components/kepgeo/reports-screen";

// Отчёты KEPgeo (спек 2026-09-26, § 4 `GET /v1/summary`, этап 5): сводка по
// парку за период. Гард — как у карты: право «KEPgeo» (это чтение — уровень
// «просмотр» достаточен), флаг платформы (180), подключение у компании.
// Сводку тянет action с экрана: страница не ждёт провайдера до первого байта.

// Сводка за год по 50 машинам у провайдера — до 30 с; сегмент с запасом.
export const maxDuration = 60;

export default async function KepgeoReportsPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "kepgeo")) redirect(homePath(session));

  const connOrgId = session.company?.id ?? session.organization.id;
  if (!(await kepgeoEnabledFor(connOrgId))) {
    const home = homePath(session);
    redirect(home === "/kepgeo" ? "/tools" : home);
  }

  const timezone = session.organization.timezone;
  // Наблюдатель без сессии поддержки сводку у провайдера не запрашивает (R1).
  return <ReportsScreen locale={resolveLocale(session.profile?.locale)} timezone={timezone} today={todayIn(timezone)} canRead={canQueryProvider(session)} />;
}
