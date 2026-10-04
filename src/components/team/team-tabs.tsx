import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";

/**
 * Вкладки раздела «Команда» (редизайн 29.09, вариант 1): «Люди · Права ·
 * Ответственные» сегментами. Ссылками — вкладка живёт в адресе и открывается
 * напрямую из напоминания. Адрес вкладка заменяет, а не копит в истории
 * (решение владельца 01.10): «назад» ведёт на прежний экран. Вкладку, на которую права нет, не рисуем: право
 * «Команда и права» открывает первые две, «Ответственные» — третью.
 */
export function TeamTabs({
  locale,
  active,
  peopleCount,
  canTeam,
  canOnline = false,
  canResp,
}: {
  locale: Locale;
  active: "people" | "rights" | "online" | "resp";
  peopleCount?: number;
  canTeam: boolean;
  /** «Онлайн» (219) — владельцу и админу компании; провайдеру — только в своей фирме, не наблюдателем в чужой. */
  canOnline?: boolean;
  canResp: boolean;
}) {
  const tabs = [
    ...(canTeam
      ? [
          {
            key: "people",
            href: "/settings/team",
            label: peopleCount ? `${t(locale, "teamTabPeople")} · ${peopleCount}` : t(locale, "teamTabPeople"),
          },
          { key: "rights", href: "/settings/team/rights", label: t(locale, "teamTabRights") },
        ]
      : []),
    ...(canOnline ? [{ key: "online", href: "/settings/team/online", label: t(locale, "teamTabOnline") }] : []),
    ...(canResp ? [{ key: "resp", href: "/settings/responsibilities", label: t(locale, "responsibilities") }] : []),
  ];
  if (tabs.length < 2) return null;
  return (
    // Ширина вкладки — по подписи (flex-auto), а не поровну: с «Онлайн» вкладок
    // четыре, и на телефоне «Ответственные» в равной колонке обрезались.
    <nav aria-label={t(locale, "team")} className="flex gap-1 rounded-2xl bg-card p-1 shadow-sm">
      {tabs.map((tab) => (
        <Link
          replace
          scroll={false}
          key={tab.key}
          href={tab.href}
          prefetch={false}
          aria-current={tab.key === active ? "page" : undefined}
          className={`flex min-h-10 min-w-0 flex-auto items-center justify-center truncate rounded-xl px-2 text-[13px] ${
            tab.key === active ? "bg-accent font-semibold text-accent-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
