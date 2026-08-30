"use client";

import Link, { useLinkStatus } from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { usePathname, useRouter } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { signOut } from "@/lib/actions/auth";
import { clearActiveOrg, startSupportSession, endSupportSession } from "@/lib/actions/platform";
import { AccessReasonDialog } from "@/components/platform/access-reason-dialog";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { InstallMenuItem } from "@/components/pwa/InstallMenuItem";

const MAX_PRIMARY = 4;

// Ошибки support-экшенов, у которых есть i18n-ключ; остальное (сырой текст
// Supabase) показываем как общее t("error") — не светим внутренности клиенту.
const KNOWN_SUPPORT_ERRORS = new Set(["accessReasonPrompt", "notFound", "supportDisabledMsg"]);

// Минут до конца support-сессии (округление вверх; 0 — сессии нет/истекла).
function minutesLeft(iso?: string | null): number {
  if (!iso) return 0;
  return Math.max(0, Math.ceil((new Date(iso).getTime() - Date.now()) / 60_000));
}

// Корневые экраны разделов: на них кнопка «назад» в шапке не нужна; на любых
// вложенных страницах (детали, формы) — показываем, чтобы можно было вернуться.
const ROOT_PATHS = new Set([
  "/fleet",
  "/fuel",
  "/scheduling",
  "/employees",
  "/inspection",
  "/complaints",
  "/marktzugang",
  "/reminders",
  "/import",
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
  isAdmin = false,
  canSchedule = false,
  canFuel = false,
  canClaims = false,
  canCompliance = false,
  canInspection = false,
  isPlatformAdmin = false,
  activeOrgName = null,
  observerMode = false,
  supportMode = false,
  supportExpiresAt = null,
  activeOrgId = null,
  supportReasonPrefill = "",
  feedbackCount = 0,
  reminderCount = 0,
}: {
  children: React.ReactNode;
  isAdmin?: boolean;
  canSchedule?: boolean;
  canFuel?: boolean;
  canClaims?: boolean;
  canCompliance?: boolean;
  canInspection?: boolean;
  isPlatformAdmin?: boolean;
  activeOrgName?: string | null;
  observerMode?: boolean;
  supportMode?: boolean;
  supportExpiresAt?: string | null;
  activeOrgId?: string | null;
  supportReasonPrefill?: string;
  feedbackCount?: number;
  reminderCount?: number;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { t } = useI18n();
  const [moreOpen, setMoreOpen] = useState(false);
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

  // Ordered modules; only the accessible ones are shown. First MAX_PRIMARY go to
  // the bottom bar, the rest fall into the "More" sheet — so the bar never overflows.
  const allModules: {
    href: string;
    label: string;
    icon: AppIconName;
    show: boolean;
    badge?: number;
  }[] = [
    { href: "/fleet", label: t("fleet"), icon: "truck", show: true },
    { href: "/fuel", label: t("fuel"), icon: "fuel", show: canFuel },
    { href: "/scheduling", label: t("scheduling"), icon: "calendar", show: canSchedule },
    { href: "/employees", label: t("employees"), icon: "users", show: true },
    { href: "/inspection", label: t("walkaround"), icon: "inspection", show: canInspection },
    { href: "/complaints", label: t("claims"), icon: "package", show: canClaims },
    { href: "/marktzugang", label: t("marktzugang"), icon: "list", show: canCompliance },
    { href: "/reminders", label: t("notifications"), icon: "bell", show: true },
    { href: "/import", label: t("importNav"), icon: "import", show: isAdmin || canFuel },
    { href: "/settings/team", label: t("team"), icon: "shield", show: isAdmin },
    { href: "/settings/responsibilities", label: t("responsibilities"), icon: "target", show: isAdmin },
    { href: "/platform", label: t("platform"), icon: "globe", show: isPlatformAdmin, badge: feedbackCount },
  ];
  const modules = allModules.filter((m) => m.show);

  const primary = modules.slice(0, MAX_PRIMARY);
  const overflow = modules.slice(MAX_PRIMARY);
  const overflowBadge = overflow.reduce((s, m) => s + (("badge" in m ? m.badge : 0) ?? 0), 0);

  const moreActive =
    pathname.startsWith("/settings") || overflow.some((m) => pathname.startsWith(m.href));

  const tabBase =
    "relative flex min-w-0 flex-1 flex-col items-center justify-center gap-1 rounded-xl px-1 py-2 text-[10px] font-medium leading-tight transition-transform duration-100 active:scale-90";
  const tabActive = "bg-accent/15 text-accent";
  const tabIdle = "text-muted-foreground hover:bg-background";

  const closeMore = () => setMoreOpen(false);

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
          <Link
            href="/reminders"
            aria-label={t("notifications")}
            className="relative shrink-0 rounded-lg p-2 text-muted-foreground hover:bg-muted"
          >
            <AppIcon name="bell" className="size-5" />
            {reminderCount > 0 && (
              <span className="absolute -top-0.5 right-0 min-w-[1.1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
                {reminderCount > 9 ? "9+" : reminderCount}
              </span>
            )}
          </Link>
        </div>
      </header>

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
              {t(KNOWN_SUPPORT_ERRORS.has(bannerError) ? bannerError : "error")}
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

      <nav className="app-nav shrink-0 border-t border-border bg-card px-1 py-2 pb-[max(0.5rem,env(safe-area-inset-bottom))]">
        <div className="flex gap-0.5">
          {primary.map((item) => {
            const active = pathname.startsWith(item.href);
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
          <button
            type="button"
            onClick={() => setMoreOpen(true)}
            aria-haspopup="dialog"
            aria-expanded={moreOpen}
            className={`relative ${tabBase} ${moreActive ? tabActive : tabIdle}`}
          >
            {overflowBadge > 0 && (
              <span className="absolute right-1 top-0.5 min-w-[1rem] rounded-full bg-red-600 px-1 text-center text-[10px] font-semibold leading-4 text-white">
                {overflowBadge}
              </span>
            )}
            <AppIcon name="more" className="size-5" />
            <span className="w-full truncate text-center">{t("more")}</span>
          </button>
        </div>
      </nav>

      {moreOpen && (
        <>
          <div
            className="fixed inset-0 z-[55] bg-black/40"
            onClick={closeMore}
            aria-hidden="true"
          />
          <div
            role="dialog"
            aria-label={t("more")}
            className="app-sheet fixed inset-x-0 bottom-0 z-[60] mx-auto w-full max-w-lg rounded-t-2xl border-t border-border bg-card p-3 pb-[max(1rem,env(safe-area-inset-bottom))] shadow-lg"
          >
            <div className="mx-auto mb-3 h-1 w-10 rounded-full bg-border" />
            <div className="space-y-1">
              {overflow.map((item) => (
                <Link
                  key={item.href}
                  href={item.href}
                  onClick={closeMore}
                  className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-foreground hover:bg-muted"
                >
                  <AppIcon name={item.icon} className="size-5" />
                  {item.label}
                  {("badge" in item ? item.badge : 0) ? (
                    <span className="ml-auto min-w-[1.25rem] rounded-full bg-red-600 px-1.5 text-center text-xs font-semibold leading-5 text-white">
                      {"badge" in item ? item.badge : 0}
                    </span>
                  ) : null}
                </Link>
              ))}
              <Link
                href="/settings"
                onClick={closeMore}
                className="flex items-center gap-3 rounded-xl px-3 py-3 text-sm font-medium text-foreground hover:bg-muted"
              >
                <AppIcon name="settings" className="size-5" />
                {t("settings")}
              </Link>
              <InstallMenuItem closeSheet={closeMore} />
              <form action={signOut}>
                <button
                  type="submit"
                  className="flex w-full items-center gap-3 rounded-xl px-3 py-3 text-left text-sm font-medium text-muted-foreground hover:bg-muted"
                >
                  <AppIcon name="logout" className="size-5" />
                  {t("logout")}
                </button>
              </form>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
