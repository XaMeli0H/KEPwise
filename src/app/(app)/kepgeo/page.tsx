import { redirect } from "next/navigation";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, hasModuleEditRight } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { resolveLocale } from "@/lib/i18n/messages";
import { kepgeoEnabledFor, readKepgeoMap, readKepgeoStatus } from "@/lib/telematics/positions-query";
import { canQueryProvider } from "@/lib/telematics/kepgeo-guard";
import { KepgeoScreen } from "@/components/kepgeo/kepgeo-screen";

// Живая карта парка (спек 2026-09-25-kepgeo-map-design) и лист машины с
// командами (спек 2026-09-26, этап 2). Право — «KEPgeo» (просмотр = карта и
// лист, «изменять» = команды); настройки подключения — «Телематика». Точки —
// из своей таблицы (крон раз в минуту), не с VPS при каждом открытии.

// Команды листа ждут подтверждения реле до 45 с (таймаут драйвера): лимит
// сегмента должен быть больше, иначе Vercel оборвёт action раньше ответа.
export const maxDuration = 60;

export default async function KepgeoPage() {
  const session = await getSessionContext();
  if (!session?.organization) redirect("/login");
  if (!hasModuleAccess(session, "kepgeo")) redirect(homePath(session));

  const locale = resolveLocale(session.profile?.locale);
  const orgId = session.organization.id;
  // Подключение живёт у компании (решение 3): депо смотрит статус через неё.
  const connOrgId = session.company?.id ?? orgId;
  // «Телематика: изменять» с пишущей подпиской (/qa 26.09, R2): подсказка
  // «Подключи в Настройки → Телематика» и сырой текст провайдера — тому, кто
  // может там что-то сохранить (спек 25.09, решение 1). С правом «просмотр»
  // форма настроек заперта, при read_only — тоже; им — «спроси администратора»,
  // а read_only объясняет своя плашка `kgReadOnly`.
  const isEditor = canEditModule(session, "telematics");

  // Фирму KEPgeo не включила платформа (180) — раздела нет, даже с правом.
  // Погашенное подключение раздел не прячет: экран объясняет «не подключено»
  // и ведёт держателя «Телематики» в настройки. Домашняя страница по правам
  // может быть этой же — тогда в «Инструменты», иначе петля (урок /fleet ↔ /login).
  if (!(await kepgeoEnabledFor(connOrgId))) {
    const home = homePath(session);
    redirect(home === "/kepgeo" ? "/tools" : home);
  }

  const [status, map] = await Promise.all([readKepgeoStatus(connOrgId, isEditor), readKepgeoMap(orgId)]);

  return (
    <KepgeoScreen
      locale={locale}
      timezone={session.organization.timezone}
      status={status}
      map={map}
      isEditor={isEditor}
      readOnly={!canWrite(session)}
      // Наблюдатель платформы без сессии поддержки только смотрит (решение 7).
      canRefresh={canQueryProvider(session)}
      // Команды: «KEPgeo: изменять» + подписка пишет (canEditModule); разблокировка —
      // то же право без биллинга (решение 9). Наблюдатель без поддержки — ни того, ни другого.
      canCommand={canEditModule(session, "kepgeo")}
      canUnblock={hasModuleEditRight(session, "kepgeo")}
      canOpenVehicle={hasModuleAccess(session, "fleet") || hasModuleAccess(session, "maintenance")}
      isDepot={orgId !== connOrgId}
    />
  );
}
