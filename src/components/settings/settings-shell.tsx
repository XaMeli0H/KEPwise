// Страница раздела настроек: на ПК слева колонка разделов для быстрого переключения,
// на телефоне — только содержимое («назад» в шапке возвращает к списку разделов).
// Колонка — чистая навигация: `qa:desktop` её не сравнивает (класс `settings-nav`).
import Link from "next/link";
import { redirect } from "next/navigation";
import { AppIcon } from "@/components/ui/app-icon";
import type { SessionContext } from "@/types/database";
import type { Locale } from "@/lib/i18n/locales";
import { t } from "@/lib/i18n/messages";
import { settingsSections, type SettingsSectionKey } from "@/lib/settings/sections";

export function SettingsShell({
  session,
  locale,
  active,
  children,
}: {
  session: SessionContext;
  locale: Locale;
  active: SettingsSectionKey;
  children: React.ReactNode;
}) {
  const sections = settingsSections(session);
  const current = sections.find((s) => s.key === active);
  // Прямой адрес раздела, в котором человеку ничего не доступно, — к списку разделов.
  if (!current) redirect("/settings");
  return (
    <div className="lg:flex lg:items-start lg:gap-6">
      <nav aria-label={t(locale, "setSectionsNav")} className="settings-nav hidden w-64 shrink-0 space-y-1 lg:sticky lg:top-4 lg:block">
        {sections.map((s) => (
          <Link
            key={s.key}
            href={s.href}
            aria-current={s.key === active ? "page" : undefined}
            className={`flex items-center gap-2.5 rounded-xl px-3 py-2 text-sm ${
              s.key === active ? "bg-accent/15 font-medium text-accent" : "text-muted-foreground hover:bg-card hover:text-foreground"
            }`}
          >
            <AppIcon name={s.icon} className="size-4 shrink-0" />
            <span className="min-w-0 truncate">{t(locale, s.titleKey)}</span>
          </Link>
        ))}
      </nav>
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <h1 className="page-title">{t(locale, current.titleKey)}</h1>
        {children}
      </div>
    </div>
  );
}
