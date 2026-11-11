"use client";

import { PlaceSheet } from "@/components/layout/place-switcher";
import { placeSwitchOptions } from "@/lib/auth/place-switch";
import { depotLabel, type DepotInfo } from "@/lib/auth/active-org";
import Link, { useLinkStatus } from "next/link";
import { Suspense, useEffect, useRef, useState, useTransition } from "react";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { clearActiveOrg, startSupportSession, endSupportSession } from "@/lib/actions/platform";
import { shouldRenewSupport } from "@/lib/platform/support-request";
import { AccessReasonDialog } from "@/components/platform/access-reason-dialog";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { KepwiseLogo } from "@/components/brand/kepwise-logo";
import { FitText } from "@/components/layout/fit-text";
import { useChatUnread } from "@/components/chat/use-chat-unread";
import { canGoBackFrom, FUEL_HOME, isWidePage, splitSectionOf } from "@/lib/layout/desktop";
import { SplitOriginTracker, useSplitBackHref } from "@/components/layout/split-origin";
import { DesktopSidebar } from "@/components/layout/desktop-sidebar";
import { DashButton } from "@/components/layout/dash-button";
import { BackIcon, DesktopBackBar, useGoBack } from "@/components/layout/desktop-back-bar";
import { edgeSwipeBackAllowed } from "@/lib/layout/edge-swipe";
import { isNativeApp } from "@/lib/native/bridge";
import { isStandalone } from "@/lib/pwa/install";
import { registerShellRefresh } from "@/components/layout/use-leave";
import { useSettledRefresh } from "@/components/ui/use-settled-refresh";
import { MapGarage } from "@/components/kepgeo/map-garage";

// Минут до конца support-сессии (округление вверх; 0 — сессии нет/истекла).
function minutesLeft(iso?: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000));
}

// Tints the tapped tab immediately while its route is loading, so navigation
// feels instant even before the new page streams in. Must live inside <Link>.
function TabPending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return (
    <span className="pointer-events-none absolute inset-0 animate-pulse rounded-full bg-accent/15" />
  );
}

export function AppShell({
  children,
  canEmployees = true,
  canFleet = true,
  canFuel = false,
  canWorkshop = false,
  canKepgeo = false,
  canWorkshopDash = false,
  desktopHint = false,
  isPlatformAdmin = false,
  activeOrgName = null,
  observerMode = false,
  supportMode = false,
  supportExpiresAt = null,
  activeOrgId = null,
  supportAccessEnabled = false,
  supportReasonPrefill = "",
  feedbackCount = 0,
  bell = null,
  bellRow = null,
  depots = [],
  companyName = null,
  companyId = null,
  companies = [],
  userId = "",
  allEligible = false,
  allActive = false,
  headIsCompany = false,
}: {
  children: React.ReactNode;
  canEmployees?: boolean;
  canFleet?: boolean;
  canFuel?: boolean;
  canWorkshop?: boolean;
  /** Карта KEPgeo вместо «Мастерской» (та уезжает в «Инструменты»). */
  canKepgeo?: boolean;
  /**
   * Чистое право на «Мастерскую» — для кнопки дашборда (спек 2026-10-12, § 8.3). Не
   * `canWorkshop`: тот у фирмы с KEPgeo ложен (вкладка уезжает в «Инструменты»), а обзор
   * мастерской у неё есть.
   */
  canWorkshopDash?: boolean;
  /** Не мобильное устройство по подсказке сервера: с xl дашборд стоит на странице, кнопки нет. */
  desktopHint?: boolean;
  isPlatformAdmin?: boolean;
  activeOrgName?: string | null;
  observerMode?: boolean;
  supportMode?: boolean;
  supportExpiresAt?: string | null;
  activeOrgId?: string | null;
  supportAccessEnabled?: boolean;
  supportReasonPrefill?: string;
  feedbackCount?: number;
  /** Колокольчик с бейджем — серверный элемент из layout (см. reminder-bell.tsx). */
  bell?: React.ReactNode;
  /** Тот же значок строкой для меню на ПК («Уведомления» — вся строка ссылка). */
  bellRow?: React.ReactNode;
  /** Депо человека внутри компании (127); переключатель — только если их больше одного. */
  depots?: DepotInfo[];
  /** Название компании над переключателем локаций (в «Инструментах»). */
  companyName?: string | null;
  /** Компания активной локации — отмечается текущей в панели шапки. */
  companyId?: string | null;
  /** Фирмы человека (23.09): две и больше — название в шапке становится кнопкой. */
  companies?: { id: string; name: string }[];
  /** Для точки непрочитанного чата у других фирм в панели фирм (202). */
  userId?: string;
  /** Метка «Все локации» доступна человеку (`session.scope.eligible`, 07.10). */
  allEligible?: boolean;
  /** Открыт общий вид «Все локации» (`session.scope.all`). */
  allActive?: boolean;
  /** «Hauptstandort» у этого человека — вид «вся фирма» (локаций больше одной, 12.10). */
  headIsCompany?: boolean;
}) {
  const pathname = usePathname();
  const goBack = useGoBack();
  // Форма закрылась шагом назад и просит перечитать экран под ней — её хук уже
  // размонтирован, устойчивый refresh держит оболочка (use-leave.ts).
  const { refresh: shellRefresh } = useSettledRefresh();
  useEffect(() => registerShellRefresh(() => shellRefresh()), [shellRefresh]);
  const { t, tError } = useI18n();
  const [exiting, startExit] = useTransition();
  // «Мастерская» без своей вкладки живёт в хабе «Инструменты» — из неё нужен «назад».
  const canGoBack = canGoBackFrom(pathname, canWorkshop);
  const fullBleed = pathname === "/kepgeo";
  // Чат фирмы (202) тоже занимает всю область под шапкой: лента прокручивается
  // сама, поле ввода стоит над нижним меню. Шапка при этом остаётся.
  const fillMain = fullBleed || pathname === "/chat";
  // ПК (спек 03.10): «Сотрудники» и «Автопарк» с lg делятся на список и
  // карточку — там `main` не прокручивается, панели прокручиваются сами.
  // Ведомость по дням (/fleet/usage) — без колонки и во всю ширину.
  const splitSection = splitSectionOf(pathname) !== null;
  const widePage = isWidePage(pathname);
  // «Назад» в разделе с колонкой: на уровень выше, а с карточки, куда вошли из другого
  // раздела (аудит топлива → машина), — обратно туда (07.10).
  const splitBackHref = useSplitBackHref(pathname);

  // Баннер платформенного админа: живой отсчёт минут support-сессии. Тик раз
  // в 30 с форсит ререндер, минуты считаются при рендере. По нулю баннер сам
  // откатывается к виду наблюдателя — сервер запись всё равно отклонит
  // (RLS проверяет expires_at), это только индикация.
  const [supportDialogOpen, setSupportDialogOpen] = useState(false);
  const [bannerError, setBannerError] = useState<string | null>(null);
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!supportExpiresAt) return;
    const id = setInterval(() => setTick((n) => n + 1), 30_000);
    return () => clearInterval(id);
  }, [supportExpiresAt]);
  const minsLeft = minutesLeft(supportExpiresAt);
  const supportActive = Boolean(supportMode && minsLeft > 0);

  // Автопродление режима поддержки. TTL сессии — час (миграция 060), а занесение
  // данных у клиента длится дольше. Истёкшая сессия не даёт ошибки: RLS молча
  // перестаёт пропускать запись, и это выглядит как «кнопка не работает».
  // Пока клиент держит доступ открытым, продлеваем сами. Ref держит момент, за
  // который уже продлевали, чтобы тик раз в 30 с не слал запрос повторно.
  const renewedFor = useRef<string | null>(null);
  useEffect(() => {
    if (!activeOrgId) return;
    if (!shouldRenewSupport({ observerMode, supportEnabled: supportAccessEnabled, minutesLeft: minsLeft })) return;
    if (renewedFor.current === supportExpiresAt) return;
    renewedFor.current = supportExpiresAt;
    void startSupportSession(activeOrgId, "");
  }, [activeOrgId, observerMode, supportAccessEnabled, minsLeft, supportExpiresAt]);

  // Свайп от левого края вправо → назад (как в Telegram/iOS). Edge-свайп, чтобы
  // не конфликтовать с горизонтальной прокруткой чипов внутри страницы. Только на
  // экране «Домой»: в приложении и во вкладке браузера «назад» от края даёт система,
  // и наш жест делал второй шаг назад (29.10, src/lib/layout/edge-swipe.ts).
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  function onTouchStart(e: React.TouchEvent) {
    const standalone = isStandalone(
      window.matchMedia?.("(display-mode: standalone)").matches ?? false,
      (navigator as Navigator & { standalone?: boolean }).standalone,
    );
    if (!edgeSwipeBackAllowed({ nativeApp: isNativeApp(), standalone })) {
      touch.current = null;
      return;
    }
    const p = e.touches[0];
    touch.current = { x: p.clientX, y: p.clientY, t: Date.now() };
  }
  function onTouchEnd(e: React.TouchEvent) {
    const s = touch.current;
    touch.current = null;
    if (!s || !canGoBack) return;
    const p = e.changedTouches[0];
    const dx = p.clientX - s.x;
    const dy = p.clientY - s.y;
    if (s.x <= 44 && dx > 70 && Math.abs(dx) > Math.abs(dy) * 1.8 && Date.now() - s.t < 600) {
      goBack();
    }
  }

  // Пять вкладок по схеме Миши: Сотрудники · Автопарк · Карты · Мастерская ·
  // Инструменты. Всё остальное (график, рекламации, настройки…) живёт внутри
  // хаба «Инструменты» — шита «Ещё» больше нет. match — префиксы путей, при
  // которых вкладка подсвечивается (например, /fuel относится к «Картам»).
  const allModules: {
    href: string;
    label: string;
    icon: AppIconName;
    show: boolean;
    match: string[];
  }[] = [
    { href: "/employees", label: t("employees"), icon: "users", show: canEmployees, match: ["/employees"] },
    { href: "/fleet", label: t("fleet"), icon: "truck", show: canFleet, match: ["/fleet"] },
    { href: FUEL_HOME, label: t("cardsNav"), icon: "fuel", show: canFuel, match: ["/cards", "/fuel"] },
    { href: "/workshop", label: t("workshopNav"), icon: "wrench", show: canWorkshop, match: ["/workshop", "/maintenance"] },
    { href: "/kepgeo", label: t("kepgeoNav"), icon: "map", show: canKepgeo, match: ["/kepgeo"] },
  ];
  const modules = allModules.filter((m) => m.show);
  // Платформенный без открытой компании видит только кабинет: вкладок
  // клиентского интерфейса нет, пока он не «зашёл в компанию» (13.09).
  const cabinetOnly = isPlatformAdmin && !activeOrgId;

  // Переход между вкладками (13.09): содержимое въезжает со стороны новой
  // вкладки, а синяя подложка в нижнем меню переезжает, а не перескакивает.
  // Индекс активной вкладки считаем один раз на рендер; направление — по
  // сравнению с предыдущим индексом (ref, чтобы не перерисовывать лишний раз).
  const cabinetTabs = [
    { href: "/platform", label: t("platform"), icon: "globe" as AppIconName, active: !pathname.startsWith("/platform/stats") && !pathname.startsWith("/platform/kepgeo") && !pathname.startsWith("/platform/minimum-wage") },
    // Хост-управление KEPgeo (этап H, спек 2026-09-26): фирмы, ключи, склад трекеров.
    { href: "/platform/kepgeo", label: t("orgKepgeo"), icon: "map" as AppIconName, active: pathname.startsWith("/platform/kepgeo") },
    { href: "/platform/stats", label: t("statsTitle"), icon: "clock" as AppIconName, active: pathname.startsWith("/platform/stats") && !pathname.startsWith("/platform/stats/load") },
    { href: "/platform/stats/load", label: t("statsLoad"), icon: "gauge" as AppIconName, active: pathname.startsWith("/platform/stats/load") },
    // Ставки минималки (232, § 5.4): ведёт платформа, фирмы читают.
    { href: "/platform/minimum-wage", label: t("minWageTitle"), icon: "euro" as AppIconName, active: pathname.startsWith("/platform/minimum-wage") },
  ];
  const tabCount = cabinetOnly ? cabinetTabs.length : modules.length + 1;
  const activeIndex = cabinetOnly
    ? Math.max(0, cabinetTabs.findIndex((c) => c.active))
    : (() => {
        const i = modules.findIndex((m) => m.match.some((p) => pathname.startsWith(p)));
        return i === -1 ? modules.length : i;
      })();
  // Предыдущий индекс — состоянием, обновляемым прямо в рендере (штатный
  // приём React для производного состояния): направление известно в том же
  // рендере, где сменился путь, и анимация стартует без лишнего кадра.
  const [prevIndex, setPrevIndex] = useState(activeIndex);
  const [direction, setDirection] = useState(0);
  // Смена вкладки показывает логотип по центру (~0,6 с), затем содержимое
  // въезжает. Локально страницы приходят мгновенно, и без этого переход не
  // виден вовсе (просьба владельца 13.09).
  const [switching, setSwitching] = useState(false);
  if (prevIndex !== activeIndex) {
    setDirection(activeIndex > prevIndex ? 1 : -1);
    setPrevIndex(activeIndex);
    setSwitching(true);
  }
  useEffect(() => {
    if (!switching) return;
    const timer = setTimeout(() => setSwitching(false), 600);
    return () => clearTimeout(timer);
  }, [switching, activeIndex]);
  // Ключ секции: смена вкладки перемонтирует обёртку и запускает анимацию входа;
  // переходы внутри вкладки (список → карточка) её не трогают.
  const sectionKey = cabinetOnly ? String(activeIndex) : `${activeIndex}`;

  // «Инструменты» подсвечиваются на своих страницах и на всём, что не накрыто
  // основными вкладками (настройки, платформа, график и т.д.).
  const toolsActive = !modules.some((m) => m.match.some((p) => pathname.startsWith(p)));

  // Шапка: компания и текущая локация (только когда локаций больше одной —
  // с одной подпись «Основная» ничего не говорит). В кабинете без компании — нет.
  const activeDepot = depots.find((d) => d.id === activeOrgId) ?? null;
  const headerCompany = cabinetOnly ? null : companyName;
  // Смена фирмы (23.09) и локации (27.09) — по названию в шапке: там человек
  // и так смотрит, где он сейчас. Фирмы и локации — каждые при двух и больше;
  // правила в placeSwitchOptions.
  const placeShow = placeSwitchOptions({ cabinetOnly, observerMode, supportMode: supportActive, companyName: headerCompany, activeOrgId, companies, depots, allEligible });
  const canSwitchPlace = placeShow.companies || placeShow.depots;
  const [placeOpen, setPlaceOpen] = useState(false);
  const chatUnread = useChatUnread(userId);
  // Смена прошла — активная организация другая (или вошли в «Все локации» и
  // вышли из них: организация та же, сменился вид): панель закрывается сама.
  const placeKey = `${activeOrgId}:${allActive}`;
  const [placeFor, setPlaceFor] = useState(placeKey);
  if (placeFor !== placeKey) {
    setPlaceFor(placeKey);
    setPlaceOpen(false);
  }
  // В общем виде «Все локации» (07.10) на месте локации — «Все локации»:
  // активная локация скрыта, данные экранов — по всем.
  const headerLocation = allActive
    ? t("allLocTitle")
    : depots.length > 1 && activeDepot
      ? depotLabel(activeDepot, t("depotHead"))
      : null;
  const placeLabel =
    placeShow.companies && placeShow.depots
      ? t("placeSwitch")
      : placeShow.companies
        ? t("companySwitch")
        : t("depotSwitch");

  // Меню слева на ПК: те же пункты, что у нижних вкладок (и те же права), в
  // кабинете — вкладки кабинета. Кнопка фирмы/локации открывает ту же панель,
  // что и название в шапке телефона; без выбора — просто название.
  const sidebarModules = cabinetOnly
    ? cabinetTabs.map((c) => ({ href: c.href, label: c.label, icon: c.icon, active: c.active, badge: c.href === "/platform" ? feedbackCount : 0 }))
    : modules.map((m) => ({ href: m.href, label: m.label, icon: m.icon, active: m.match.some((p) => pathname.startsWith(p)) }));
  // Кнопка дашборда раздела (спек 2026-10-12, § 8.1): в шапке телефона слева от
  // колокольчика и строкой меню над «Уведомлениями». Право на дашборд — право на раздел.
  // Своя граница Suspense: кнопка читает параметры адреса (useSearchParams).
  const dashRights = { employees: canEmployees, fleet: canFleet, workshop: canWorkshopDash };
  const dashRow = cabinetOnly ? null : (
    <Suspense fallback={null}>
      <DashButton variant="row" rights={dashRights} desktop={desktopHint} />
    </Suspense>
  );
  const sidebarTools = cabinetOnly ? null : { label: t("toolsNav"), active: toolsActive, badge: feedbackCount };
  const sidebarCompany = headerCompany ? (
    canSwitchPlace ? (
      <button
        type="button"
        onClick={() => setPlaceOpen(true)}
        aria-label={placeLabel}
        aria-haspopup="dialog"
        aria-expanded={placeOpen}
        className="flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
      >
        <span className="min-w-0 flex-1">
          <span className="block truncate font-semibold leading-tight text-foreground">{headerCompany}</span>
          {headerLocation && (
            <span className="mt-0.5 block truncate text-xs leading-tight text-muted-foreground">{headerLocation}</span>
          )}
        </span>
        <AppIcon name="chevron" className="size-4 shrink-0 text-muted-foreground" />
      </button>
    ) : (
      <div className="px-3 py-2">
        <p className="truncate font-semibold leading-tight text-foreground">{headerCompany}</p>
        {headerLocation && <p className="mt-0.5 truncate text-xs leading-tight text-muted-foreground">{headerLocation}</p>}
      </div>
    )
  ) : null;

  const tabBase =
    "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-0.5 rounded-full px-1 py-1.5 text-[10px] font-medium leading-tight transition-transform duration-100 active:scale-90";
  // В тёмном акцент #2563eb на тёмно-синем — около 3:1; подпись вкладки светлее (стенд 10.10).
  const tabActiveText = "text-accent dark:text-blue-400";
  const tabIdle = "text-muted-foreground hover:bg-background";

  return (
    // С lg (1024 px) корень — строка «меню слева + область»: колонка телефона
    // целиком лежит в обёртке справа, а до lg обёртка — единственный ребёнок,
    // и телефон не меняется ни на пиксель.
    <div className="app-root mx-auto flex h-dvh w-full max-w-lg flex-col overflow-hidden bg-background lg:max-w-none lg:flex-row">
      <DesktopSidebar modules={sidebarModules} tools={sidebarTools} companyButton={sidebarCompany} dashRow={dashRow} bellRow={bellRow} />
      <div className="app-column flex min-h-0 min-w-0 flex-1 flex-col">
      {/* На карте KEPgeo шапки нет: весь экран под карту (просьба владельца 27.09).
          Фирма/локация и колокольчик доступны на любой другой вкладке.
          С lg шапки нет нигде: фирма и колокольчик — в меню слева. */}
      {!fullBleed && (
      <header className="app-header z-10 shrink-0 border-b border-border bg-card/95 px-4 py-3 backdrop-blur lg:hidden">
        {/* С компанией шапка — сетка из трёх колонок с РАВНЫМИ краями
            (minmax(0,1fr)): середина стоит по центру экрана, а не по центру
            свободного места. На подстраницах слева ещё кнопка «назад», поэтому
            логотип меньше и без лозунга, а середина уже (просьба владельца 13.09). */}
        <div
          className={
            headerCompany
              ? `grid items-center gap-1 ${canGoBack ? "grid-cols-[minmax(0,1fr)_36%_minmax(0,1fr)]" : "grid-cols-[minmax(0,1fr)_38%_minmax(0,1fr)]"}`
              : "flex items-center justify-between gap-2"
          }
        >
          <div className="flex min-w-0 items-center gap-1.5 overflow-hidden">
            {canGoBack && (
              <button
                type="button"
                onClick={goBack}
                aria-label={t("back")}
                className="-ml-1.5 flex size-8 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted"
              >
                <BackIcon />
              </button>
            )}
            <div className="min-w-0">
              <KepwiseLogo size={headerCompany && canGoBack ? 18 : 22} />
              {/* Рядом с названием компании лозунг в два ряда, чтобы названию
                  хватило места; на подстраницах с «назад» его нет. */}
              {!(headerCompany && canGoBack) && (
                <p className={headerCompany ? "mt-0.5 text-[10px] leading-tight text-muted-foreground" : "mt-0.5 text-xs leading-tight text-muted-foreground"}>
                  {/* Лозунг двумя строками без точек: «Умная логистика / Лучший контроль» (просьба владельца 13.09). */}
                  {t("tagline")
                    .split(/\.\s*/)
                    .filter(Boolean)
                    .map((line, i) => (
                      <span key={i} className="block whitespace-nowrap">{line}</span>
                    ))}
                </p>
              )}
            </div>
          </div>
          {/* Компания человека и локация, в которой он сейчас; длинное имя
              обрезается многоточием. */}
          {headerCompany && (
            <div className="min-w-0 text-center">
              {/* Название всегда целиком: по месту — крупнее, где тесно — мельче и в две строки, а не обрезается (решение 13.09). */}
              {canSwitchPlace ? (
                <button
                  type="button"
                  onClick={() => setPlaceOpen(true)}
                  aria-label={placeLabel}
                  aria-haspopup="dialog"
                  aria-expanded={placeOpen}
                  className="w-full rounded-lg px-1 hover:bg-muted focus-visible:outline-2 focus-visible:outline-accent"
                >
                  <FitText text={headerCompany} max={17} min={11} className="font-semibold leading-tight text-foreground" />
                  {/* Локация — внутри кнопки: по ней тоже тянутся, когда хотят
                      сменить. Разметка та же, что без кнопки, — шапка не прыгает. */}
                  {headerLocation && (
                    <span className="mt-0.5 block truncate text-xs leading-tight text-muted-foreground">{headerLocation}</span>
                  )}
                </button>
              ) : (
                <>
                  <FitText text={headerCompany} max={17} min={11} className="font-semibold leading-tight text-foreground" />
                  {headerLocation && (
                    <p className="mt-0.5 truncate text-xs leading-tight text-muted-foreground">{headerLocation}</p>
                  )}
                </>
              )}
            </div>
          )}
          {/* Колокольчик приходит из layout готовым серверным элементом под
              Suspense: число на нём считается ПОСЛЕ отдачи страницы, а не до. */}
          <div className={headerCompany ? "flex justify-end" : "contents"}>
            {/* Кнопка дашборда — слева от колокольчика (решение владельца 12.10). Без
                компании (кабинет платформы) разделов нет — и кнопки нет. */}
            {headerCompany && (
              <Suspense fallback={null}>
                <DashButton variant="icon" rights={dashRights} desktop={desktopHint} />
              </Suspense>
            )}
            {bell}
          </div>
        </div>
      </header>
      )}

      <PlaceSheet
        open={placeOpen}
        onClose={() => setPlaceOpen(false)}
        show={placeShow}
        companies={companies}
        depots={depots}
        activeId={activeOrgId}
        companyId={companyId}
        companyName={companyName}
        pathname={pathname}
        unreadCompanies={chatUnread}
        allActive={allActive}
        headIsCompany={headIsCompany}
      />

      {/* Локацию меняют по названию компании в шапке (27.09). Прежний выпадающий
          список в «Инструментах» (13.09) убран 29.09: два переключателя одного и
          того же на одном экране читались как ошибка. */}

      {isPlatformAdmin && activeOrgName && (
        <div
          className={`shrink-0 px-4 py-1.5 text-xs ${
            supportActive
              ? "bg-amber-500/15 text-amber-600 dark:text-amber-400"
              : "bg-accent/10 text-accent"
          }`}
        >
          <div className="flex items-center justify-between gap-2">
            <span className="truncate">
              {observerMode ? (
                supportActive ? (
                  <><AppIcon name="wrench" className="inline size-3.5 -translate-y-px" /> {t("supportBanner").replace("{min}", String(minsLeft))} · {activeOrgName}</>
                ) : (
                  <><AppIcon name="eye" className="inline size-3.5 -translate-y-px" /> {t("observerBanner").replace("{org}", activeOrgName)}</>
                )
              ) : (
                <><AppIcon name="globe" className="inline size-3.5 -translate-y-px" /> {t("activeOrgBanner").replace("{org}", activeOrgName)}</>
              )}
            </span>
            <span className="flex shrink-0 items-center gap-2">
              {observerMode && !supportActive && (
                <button
                  type="button"
                  disabled={exiting}
                  onClick={() => {
                    setBannerError(null);
                    setSupportDialogOpen(true);
                  }}
                  className="font-medium underline disabled:opacity-50"
                >
                  {t("supportModeBtn")}
                </button>
              )}
              {observerMode && supportActive && (
                <button
                  type="button"
                  disabled={exiting}
                  onClick={() => {
                    if (!activeOrgId) return;
                    setBannerError(null);
                    startExit(async () => {
                      const r = await endSupportSession(activeOrgId);
                      setBannerError(r.ok ? null : (r.error ?? "error"));
                    });
                  }}
                  className="font-medium underline disabled:opacity-50"
                >
                  {t("supportEndBtn")}
                </button>
              )}
              <button
                type="button"
                disabled={exiting}
                onClick={() => startExit(() => clearActiveOrg())}
                className="font-medium underline disabled:opacity-50"
              >
                {t("toCabinet")}
              </button>
            </span>
          </div>
          {bannerError && (
            <p className="mt-0.5 text-danger">
              {tError(bannerError)}
            </p>
          )}
        </div>
      )}
      <AccessReasonDialog
        open={supportDialogOpen}
        defaultReason={supportReasonPrefill}
        onClose={() => setSupportDialogOpen(false)}
        onConfirm={(reason) => {
          setSupportDialogOpen(false);
          if (!activeOrgId) return;
          startExit(async () => {
            const r = await startSupportSession(activeOrgId, reason);
            setBannerError(r.ok ? null : (r.error ?? "error"));
          });
        }}
      />

      {/* Only the content scrolls; header + nav stay put (no iOS fixed-bar jitter).
          pb leaves room so the floating install banner never covers buttons.
          pb-20 (телефон) и lg:pb-28 (ПК) меняются вместе с липкими панелями отчётов
          (src/components/reports/*-form.tsx): их тень shadow-[0_5rem…] / lg:shadow-[0_7rem…]
          закрывает ровно этот отступ, иначе под панелью просвечивает список. */}
      <main
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        // Карта KEPgeo занимает всю область без полей и не прокручивается:
        // прокручивается её шторка. Обёртка вкладки на ней — absolute inset-0:
        // h-full у ребёнка flex-1 без явной высоты main схлопывается в ноль.
        // ПК: поля шире и запас снизу под плавающие кнопки чата. В разделах с
        // колонкой с xl (1280) main не прокручивается — панели сами; на lg
        // (1024–1279) колонки ещё нет (меню 336 + список 360 оставили бы
        // карточке ~280 px — решение владельца 03.10), и раздел — обычная страница.
        className={`relative flex-1 overscroll-contain ${
          fillMain
            ? // Без шапки верх карты сам отступает от «чёлки» и часов телефона. С lg (ПК и
              // планшет) отступ уже дала колонка (.app-column), второй раз не нужен.
              `overflow-hidden${fullBleed ? " pt-[env(safe-area-inset-top)] lg:pt-0" : ""}`
            : `overflow-y-auto px-4 pt-4 pb-20 lg:px-8 lg:pt-6 lg:pb-28${
                splitSection ? " xl:flex xl:flex-col xl:overflow-hidden xl:px-0 xl:pt-0 xl:pb-0" : ""
              }`
        }`}
      >
        {/* Вне блока с ключом вкладки: при смене вкладки он перемонтируется, и сторож забыл
            бы, откуда пришли, — а нужен ему именно переход между вкладками (аудит → машина). */}
        <Suspense fallback={null}>
          <SplitOriginTracker />
        </Suspense>
        {switching && (
          <div className="tab-switch-overlay absolute inset-0 z-20 flex items-center justify-center bg-background" aria-hidden="true">
            <KepwiseLogo size={28} animate="once" className="kw-fast" />
          </div>
        )}
        {/* Ключ только по вкладке: перемонтирование после оверлея давало вспышку.
            Пока идёт логотип, анимация въезда стоит на первом кадре (tab-wait)
            и стартует, когда оверлей исчезает. */}
        {/* ПК: обычная страница — по центру, max-w-3xl; широкая ведомость — во
            всю ширину; раздел с колонкой с xl — колонка на всю высоту (плашки
            из layout стоят в ней над разделом, отступ — их). */}
        <div
          key={sectionKey}
          className={`tab-enter ${direction > 0 ? "from-right" : direction < 0 ? "from-left" : ""} ${switching ? "tab-wait" : ""} ${
            fillMain
              ? "kg-full absolute inset-0 flex flex-col"
              : `lg:mx-auto lg:w-full ${widePage ? "lg:max-w-none" : "lg:max-w-3xl"}${
                  splitSection ? " tab-split xl:mx-0 xl:max-w-none xl:flex xl:min-h-0 xl:flex-1 xl:flex-col xl:px-6 xl:pt-4" : ""
                }`
          }`}
        >
          {/* «Назад» на ПК — строкой над содержимым; в разделах с колонкой с xl
              её ставит сама панель карточки, здесь — только на lg. На карте — нет. */}
          <DesktopBackBar show={canGoBack && !fullBleed} hideAtXl={splitSection} href={splitSection ? splitBackHref : undefined} />
          {children}
        </div>
      </main>
      {/* Гараж живой карты KEPgeo: вне блока с ключом вкладки, чтобы пережить смену раздела. */}
      {canKepgeo && <MapGarage />}

      {cabinetOnly ? (
        // Вкладки кабинета: «Платформа» и «Активность». Клиентских вкладок
        // здесь нет — они появляются после «Зайти в компанию».
        <nav className="app-nav shrink-0 border-t border-border bg-card px-1 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
          <div className="relative flex gap-0.5">
            <TabPill count={tabCount} index={activeIndex} />
            {cabinetTabs.map((item) => (
              <Link key={item.href} href={item.href} className={`${tabBase} ${item.active ? tabActiveText : tabIdle}`}>
                <TabPending />
                {item.href === "/platform" && feedbackCount > 0 && (
                  <span className="absolute right-1 top-0.5 min-w-[1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
                    {feedbackCount}
                  </span>
                )}
                <AppIcon name={item.icon} className="size-[1.375rem]" />
                <span className="w-full truncate text-center">{item.label}</span>
              </Link>
            ))}
          </div>
        </nav>
      ) : (
      <nav className="app-nav shrink-0 border-t border-border bg-card px-1 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] lg:hidden">
        <div className="relative flex gap-0.5">
          <TabPill count={tabCount} index={activeIndex} />
          {modules.map((item) => {
            const active = item.match.some((p) => pathname.startsWith(p));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`${tabBase} ${active ? tabActiveText : tabIdle}`}
              >
                <TabPending />
                <AppIcon name={item.icon} className="size-[1.375rem]" />
                <span className="w-full truncate text-center">{item.label}</span>
              </Link>
            );
          })}
          <Link
            href="/tools"
            className={`${tabBase} ${toolsActive ? tabActiveText : tabIdle}`}
          >
            <TabPending />
            {feedbackCount > 0 && (
              <span className="absolute right-1 top-0.5 min-w-[1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
                {feedbackCount}
              </span>
            )}
            <AppIcon name="grid" className="size-[1.375rem]" />
            <span className="w-full truncate text-center">{t("toolsNav")}</span>
          </Link>
        </div>
      </nav>
      )}
      </div>
    </div>
  );
}


/**
 * Синяя подложка под активной вкладкой. Вкладки равной ширины (flex-1), поэтому
 * ширина — 1/count, а позиция — translateX(index·100%); переезд — transition.
 */
function TabPill({ count, index }: { count: number; index: number }) {
  return (
    <span
      aria-hidden="true"
      className="tab-pill pointer-events-none absolute inset-y-0 left-0 rounded-full bg-accent/15"
      style={{ width: `calc((100% - ${(count - 1) * 0.125}rem) / ${count})`, transform: `translateX(calc(${index} * (100% + 0.125rem)))` }}
    />
  );
}
