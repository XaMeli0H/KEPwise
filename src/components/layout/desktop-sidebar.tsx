"use client";

// Меню слева на ПК (спек docs/superpowers/specs/2026-10-03-desktop-layout-design.md,
// этап 1). До ширины lg (1024 px) его нет вовсе — телефон остаётся с нижними
// вкладками пиксель в пиксель. Пункты — тот же массив `modules` с теми же
// правами, что у вкладок (собирает оболочка, одно место правды); в кабинете
// платформы — вкладки кабинета без «Инструментов». Кнопка фирмы/локации и
// колокольчик — те же элементы, что в шапке телефона, приходят готовыми.
// Чат и ассистент в меню не живут: они остаются плавающими кнопками справа
// снизу (решение владельца 03.10).
import Link, { useLinkStatus } from "next/link";
import { usePathname } from "next/navigation";
import { AppIcon, type AppIconName } from "@/components/ui/app-icon";
import { KepwiseLogo } from "@/components/brand/kepwise-logo";
import { useI18n } from "@/lib/i18n/context";

export interface SidebarModule {
  href: string;
  label: string;
  icon: AppIconName;
  active: boolean;
  /** Красная цифра у пункта (в кабинете — необработанная обратная связь). */
  badge?: number;
}

export interface SidebarTools {
  label: string;
  active: boolean;
  badge: number;
}

// Подсветка нажатого пункта, пока его страница грузится (как TabPending у вкладок).
function LinkPending() {
  const { pending } = useLinkStatus();
  if (!pending) return null;
  return <span className="pointer-events-none absolute inset-0 animate-pulse rounded-xl bg-accent/15" />;
}

function SidebarLink({ href, icon, label, active, badge = 0 }: SidebarModule) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={`relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
        active ? "bg-accent/15 text-accent" : "text-muted-foreground hover:bg-muted hover:text-foreground"
      }`}
    >
      <LinkPending />
      <AppIcon name={icon} className="size-5 shrink-0" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {badge > 0 && (
        <span className="min-w-5 rounded-full bg-red-600 px-1.5 text-center text-[11px] font-semibold leading-5 text-white">
          {badge}
        </span>
      )}
    </Link>
  );
}

export function DesktopSidebar({
  modules,
  tools,
  companyButton,
  dashRow = null,
  bellRow,
}: {
  modules: SidebarModule[];
  /** `null` — кабинет платформы: пункта «Инструменты» там нет. */
  tools: SidebarTools | null;
  /** Кнопка фирмы/локации из оболочки (открывает ту же PlaceSheet) или просто название. */
  companyButton: React.ReactNode;
  /** «Дашборд» раздела строкой над «Уведомлениями» (спек 2026-10-12, § 8.1); вне разделов с дашбордом — пусто. */
  dashRow?: React.ReactNode;
  /** «Уведомления» строкой меню — элемент из layout с тем же счётчиком, что у колокольчика в шапке. */
  bellRow: React.ReactNode;
}) {
  const { t } = useI18n();
  // «Настройки» (R25, 04.10): на телефоне профиль открывают через «Инструменты»,
  // на ПК — ещё и прямым пунктом внизу меню. Оболочка считает /settings частью
  // «Инструментов»; здесь подсвечиваем один пункт — «Настройки».
  const pathname = usePathname();
  const settingsActive = pathname.startsWith("/settings");
  // «Уведомления» и чат на телефоне живут внутри «Инструментов», а в меню слева у
  // уведомлений своя строка, чат открывается своей кнопкой. Подсвечивать на них ещё и
  // «Инструменты» — две подсветки разом или подсветка не того пункта (прогон на iPad, 11.11).
  const ownRowActive = settingsActive || pathname.startsWith("/reminders") || pathname === "/chat" || pathname.startsWith("/chat/");
  return (
    <aside className="app-sidebar hidden h-full w-[336px] shrink-0 flex-col lg:flex">
      <div className="px-5 pb-2 pt-5">
        <KepwiseLogo size={22} />
        {/* Лозунг двумя строками без точек — как в шапке телефона. */}
        <p className="mt-0.5 text-[10px] leading-tight text-muted-foreground">
          {t("tagline")
            .split(/\.\s*/)
            .filter(Boolean)
            .map((line, i) => (
              <span key={i} className="block whitespace-nowrap">{line}</span>
            ))}
        </p>
      </div>
      {companyButton && <div className="px-3 pb-2">{companyButton}</div>}
      <nav aria-label={t("mainMenu")} className="desk-scroll flex min-h-0 flex-1 flex-col gap-0.5 overflow-y-auto px-3 py-2">
        {modules.map((m) => (
          <SidebarLink key={m.href} {...m} />
        ))}
        {tools && <SidebarLink href="/tools" icon="grid" label={tools.label} active={tools.active && !ownRowActive} badge={tools.badge} />}
      </nav>
      {/* «Уведомления» — вся строка ссылка, как остальные пункты (замечание
          владельца 04.10: текст не кликался, ссылкой была только иконка). */}
      <div className="border-t border-border px-3 pt-2">
        {dashRow}
        {bellRow}
      </div>
      {/* В кабинете платформы (tools: null) настроек фирмы нет — как и «Инструментов». */}
      {tools && (
        <div className="px-3 pb-3">
          <SidebarLink href="/settings" icon="settings" label={t("settings")} active={settingsActive} />
        </div>
      )}
    </aside>
  );
}
