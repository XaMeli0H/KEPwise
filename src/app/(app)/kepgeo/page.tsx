import { redirect } from "next/navigation";
import { canEditModule, canWrite, getSessionContext, hasModuleAccess, hasModuleEditRight } from "@/lib/auth/session";
import { homePath } from "@/lib/auth/home";
import { isAllScope, scopeOrgIds } from "@/lib/auth/scope";
import { todayIn } from "@/lib/i18n/datetime";
import { resolveLocale, t } from "@/lib/i18n/messages";
import { depotLabel } from "@/lib/auth/active-org";
import { kepgeoEnabledFor, readKepgeoMap, readKepgeoStatus } from "@/lib/telematics/positions-query";
import { canQueryProvider, isDepotScope, scopePositions } from "@/lib/telematics/kepgeo-guard";
import { KepgeoScreen } from "@/components/kepgeo/kepgeo-screen";

// Живая карта парка (спек 2026-09-25-kepgeo-map-design) и лист машины с
// командами (спек 2026-09-26, этап 2). Право — «KEPgeo» (просмотр = карта и
// лист, «изменять» = команды); настройки подключения — «Телематика». Точки —
// из своей таблицы (крон: раз в 30 с, пока кто-то фирмы в KEPgeo, иначе раз в
// 5 минут — positions-cadence.ts), не с VPS при каждом открытии.
//
// С 27.09 здесь же — все разделы KEPgeo вкладками шторки (события, зоны,
// отчёты, журнал, история машины: /kepgeo?tab=…, ?history=veh_N). Старые
// адреса разделов ведут сюда. Гард у всех вкладок — этот: право «KEPgeo» и
// флаг платформы; что можно внутри вкладки — решают её действия, как раньше.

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
  //
  // Флаг спрашиваем в ОДНОЙ волне с данными (спек speed § 5.5, «волнами, не
  // ступенями»): право модуля уже проверено выше, а при выключенном флаге всё
  // прочитанное выбрасывается редиректом и до экрана не доходит. Поле зрения
  // (фильтр событий, привязка к зонам) — сервисным ключом: у компании это
  // машины и её депо, RLS точек пускает только в свою организацию. Его две
  // ступени (RPC депо → точки) идут внутри волны и короче карты (точки и парк →
  // подпись фото), так что пути первого байта не удлиняют.
  const [enabled, status, map, scope] = await Promise.all([
    kepgeoEnabledFor(connOrgId),
    readKepgeoStatus(connOrgId, isEditor),
    // «Hauptstandort» (29.10, владелец): карта — машины всех депо, где у человека есть
    // право «KEPgeo»; в обычной локации — только её. Список — из сессии, не из запроса.
    readKepgeoMap(session.organization, undefined, scopeOrgIds(session, "kepgeo")),
    scopePositions(orgId, connOrgId),
  ]);
  if (!enabled) {
    const home = homePath(session);
    redirect(home === "/kepgeo" ? "/tools" : home);
  }
  const canRead = canQueryProvider(session);
  // Карта «Hauptstandort» собрана из нескольких депо — лист машины назовёт её локацию.
  const mapOrgIds = new Set(scopeOrgIds(session, "kepgeo"));
  const depotNames =
    mapOrgIds.size > 1
      ? Object.fromEntries(session.depots.filter((d) => mapOrgIds.has(d.id)).map((d) => [d.id, depotLabel(d, t(locale, "depotHead"))]))
      : undefined;
  const depot = isDepotScope(orgId, connOrgId);

  return (
    <KepgeoScreen
      locale={locale}
      timezone={session.organization.timezone}
      today={todayIn(session.organization.timezone)}
      status={status}
      map={map}
      scopeVehicles={scope.map((p) => ({ externalId: p.external_id, plate: p.plate || p.external_id }))}
      isEditor={isEditor}
      readOnly={!canWrite(session)}
      // Наблюдатель платформы без сессии поддержки только смотрит (решение 7).
      canRefresh={canRead}
      // Команды: «KEPgeo: изменять» + подписка пишет (canEditModule); разблокировка —
      // то же право без биллинга (решение 9). Наблюдатель без поддержки — ни того, ни другого.
      canCommand={canEditModule(session, "kepgeo")}
      canUnblock={hasModuleEditRight(session, "kepgeo")}
      canOpenVehicle={hasModuleAccess(session, "fleet") || hasModuleAccess(session, "maintenance")}
      // Ссылка «Указать объём бака» ведёт в правку карточки: только с правом записи в автопарк.
      canEditVehicle={canEditModule(session, "fleet")}
      // Зоны: смотреть — любой с правом; писать — «изменять» + подписка + компания (не депо) + не наблюдатель.
      hasZoneEditRight={hasModuleEditRight(session, "kepgeo")}
      canEditZones={canEditModule(session, "kepgeo") && canRead && !depot}
      isDepot={depot}
      userId={session.userId}
      orgId={orgId}
      // Область рендера: ответ живого опроса из другой (общий вид в соседней вкладке) не показывается.
      scope={isAllScope(session) ? "all" : "org"}
      depotNames={depotNames}
    />
  );
}
