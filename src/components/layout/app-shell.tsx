"use client";

import { DepotSwitcher } from "@/components/layout/depot-switcher";
import type { DepotInfo } from "@/lib/auth/active-org";
import Link, { useLinkStatus } from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { clearActiveOrg, startSupportSession, endSupportSession } from "@/lib/actions/platform";
import { shouldRenewSupport } from "@/lib/platform/support-request";
import { AccessReasonDialog } from "@/components/platform/access-reason-dialog";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";

// Минут до конца support-сессии (округление вверх; 0 — сессии нет/истекла).
function minutesLeft(iso?: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000));
}

// Корневые экраны разделов: на них кнопка «назад» в шапке не нужна; на любых
// вложенных страницах (детали, формы) — показываем, чтобы можно было вернуться.
// /complaints, /scheduling, /inspection, /import, /reminders живут внутри
// хаба /tools (см. HubLink в app/(app)/tools/page.tsx) — они больше не
// корневые, иначе из них некуда вернуться кнопкой «назад» в хаб.
const ROOT_PATHS = new Set([
  "/fleet",
  "/fuel",
  "/cards",
  "/workshop",
  "/tools",
  "/employees",
  "/marktzugang",
  "/settings",
  "/settings/team",
  "/settings/responsibilities",
]);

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
  depots = [],
}: {
  children: React.ReactNode;
  canEmployees?: boolean;
  canFleet?: boolean;
  canFuel?: boolean;
  canWorkshop?: boolean;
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
  /** Депо человека внутри компании (127); переключатель — только если их больше одного. */
  depots?: DepotInfo[];
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t, tError } = useI18n();
  const [exiting, startExit] = useTransition();
  const canGoBack = !ROOT_PATHS.has(pathname);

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
  // не конфликтовать с горизонтальной прокруткой чипов внутри страницы.
  const touch = useRef<{ x: number; y: number; t: number } | null>(null);
  function onTouchStart(e: React.TouchEvent) {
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
      router.back();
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
    { href: "/cards", label: t("cardsNav"), icon: "fuel", show: canFuel, match: ["/cards", "/fuel"] },
    { href: "/workshop", label: t("workshopNav"), icon: "wrench", show: canWorkshop, match: ["/workshop", "/maintenance"] },
  ];
  const modules = allModules.filter((m) => m.show);
  // Платформенный без открытой компании видит только кабинет: вкладок
  // клиентского интерфейса нет, пока он не «зашёл в компанию» (13.09).
  const cabinetOnly = isPlatformAdmin && !activeOrgId;

  // «Инструменты» подсвечиваются на своих страницах и на всём, что не накрыто
  // основными вкладками (настройки, платформа, график и т.д.).
  const toolsActive = !modules.some((m) => m.match.some((p) => pathname.startsWith(p)));

  const tabBase =
    "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[10px] font-medium leading-tight transition-transform duration-100 active:scale-90";
  const tabActive = "bg-accent/15 text-accent";
  const tabIdle = "text-muted-foreground hover:bg-background";

  return (
    <div className="app-root mx-auto flex h-dvh w-full max-w-lg flex-col overflow-hidden bg-background">
      <header className="app-header z-10 shrink-0 border-b border-border bg-card/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            {canGoBack && (
              <button
                type="button"
                onClick={() => router.back()}
                aria-label={t("back")}
                className="-ml-1 flex size-9 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-muted"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="size-5">
                  <path d="M15 6l-6 6 6 6" />
                </svg>
              </button>
            )}
            <div className="min-w-0">
              <p className="truncate text-lg font-semibold text-foreground">{t("appName")}</p>
              <p className="truncate text-xs text-muted-foreground">{t("tagline")}</p>
            </div>
          </div>
          {/* Колокольчик приходит из layout готовым серверным элементом под
              Suspense: число на нём считается ПОСЛЕ отдачи страницы, а не до. */}
          {bell}
        </div>
      </header>

      {activeOrgId && depots.length > 1 && <DepotSwitcher depots={depots} activeId={activeOrgId} />}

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
          pb leaves room so the floating install banner never covers buttons. */}
      <main
        onTouchStart={onTouchStart}
        onTouchEnd={onTouchEnd}
        className="flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-20"
      >
        {children}
      </main>

      {cabinetOnly ? (
        // Вкладки кабинета: «Платформа» и «Активность». Клиентских вкладок
        // здесь нет — они появляются после «Зайти в компанию».
        <nav className="app-nav shrink-0 border-t border-border bg-card px-1 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
          <div className="flex gap-0.5">
            {(
              [
                { href: "/platform", label: t("platform"), icon: "globe" as AppIconName, active: !pathname.startsWith("/platform/stats") },
                { href: "/platform/stats", label: t("statsTitle"), icon: "clock" as AppIconName, active: pathname.startsWith("/platform/stats") && !pathname.startsWith("/platform/stats/load") },
                { href: "/platform/stats/load", label: t("statsLoad"), icon: "gauge" as AppIconName, active: pathname.startsWith("/platform/stats/load") },
              ] as const
            ).map((item) => (
              <Link key={item.href} href={item.href} className={`${tabBase} ${item.active ? tabActive : tabIdle}`}>
                <TabPending />
                {item.href === "/platform" && feedbackCount > 0 && (
                  <span className="absolute right-1 top-0.5 min-w-[1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
                    {feedbackCount}
                  </span>
                )}
                <AppIcon name={item.icon} className="size-5" />
                <span className="w-full truncate text-center">{item.label}</span>
              </Link>
            ))}
          </div>
        </nav>
      ) : (
      <nav className="app-nav shrink-0 border-t border-border bg-card px-1 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="flex gap-0.5">
          {modules.map((item) => {
            const active = item.match.some((p) => pathname.startsWith(p));
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`${tabBase} ${active ? tabActive : tabIdle}`}
              >
                <TabPending />
                <AppIcon name={item.icon} className="size-5" />
                <span className="w-full truncate text-center">{item.label}</span>
              </Link>
            );
          })}
          <Link
            href="/tools"
            className={`${tabBase} ${toolsActive ? tabActive : tabIdle}`}
          >
            <TabPending />
            {feedbackCount > 0 && (
              <span className="absolute right-1 top-0.5 min-w-[1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
                {feedbackCount}
              </span>
            )}
            <AppIcon name="grid" className="size-5" />
            <span className="w-full truncate text-center">{t("toolsNav")}</span>
          </Link>
        </div>
      </nav>
      )}
    </div>
  );
}
