"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { signOut } from "@/lib/actions/auth";

export function AppShell({
  children,
  unreadCount = 0,
  isAdmin = false,
  canSchedule = false,
  canFuel = false,
}: {
  children: React.ReactNode;
  unreadCount?: number;
  isAdmin?: boolean;
  canSchedule?: boolean;
  canFuel?: boolean;
}) {
  const pathname = usePathname();
  const { t } = useI18n();

  const nav = [
    { href: "/fleet", label: t("fleet") },
    { href: "/employees", label: t("employees") },
    ...(canFuel ? [{ href: "/fuel", label: t("fuel") }] : []),
    ...(canSchedule ? [{ href: "/scheduling", label: t("scheduling") }] : []),
    ...(isAdmin ? [{ href: "/settings/team", label: t("team") }] : []),
  ];

  return (
    <div className="mx-auto flex min-h-full w-full max-w-lg flex-col bg-background">
      <header className="sticky top-0 z-10 border-b border-border bg-card/95 px-4 py-3 backdrop-blur">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-lg font-semibold text-foreground">{t("appName")}</p>
            <p className="text-xs text-muted-foreground">{t("tagline")}</p>
          </div>
          <div className="flex items-center gap-2">
            {unreadCount > 0 && (
              <span className="rounded-full bg-red-500 px-2 py-0.5 text-xs font-medium text-white">
                {unreadCount} {t("unreadNotifications")}
              </span>
            )}
            <Link
              href="/settings"
              aria-label={t("settings")}
              className="rounded-lg px-2 py-1 text-lg leading-none text-muted-foreground hover:bg-muted"
            >
              ⚙
            </Link>
          </div>
        </div>
      </header>

      <main className="flex-1 px-4 py-4">{children}</main>

      <nav className="sticky bottom-0 border-t border-border bg-card px-1 py-1.5 pb-[max(0.375rem,env(safe-area-inset-bottom))]">
        <div className="flex gap-0.5">
          {nav.map((item) => {
            const active = pathname.startsWith(item.href);
            return (
              <Link
                key={item.href}
                href={item.href}
                className={`min-w-0 flex-1 rounded-lg px-1 py-2 text-center text-[11px] font-medium leading-tight ${
                  active
                    ? "bg-accent/15 text-accent"
                    : "text-muted-foreground hover:bg-background"
                }`}
              >
                {item.label}
              </Link>
            );
          })}
          <form action={signOut} className="min-w-0 flex-1">
            <button
              type="submit"
              className="w-full rounded-lg px-1 py-2 text-center text-[11px] font-medium leading-tight text-muted-foreground hover:bg-background"
            >
              {t("logout")}
            </button>
          </form>
        </div>
      </nav>
    </div>
  );
}
