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
  canResp,
}: {
  locale: Locale;
  active: "people" | "rights" | "resp";
  peopleCount?: number;
  canTeam: boolean;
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
    ...(canResp ? [{ key: "resp", href: "/settings/responsibilities", label: t(locale, "responsibilities") }] : []),
  ];
  if (tabs.length < 2) return null;
  return (
    <nav
      aria-label={t(locale, "team")}
      className="grid gap-1 rounded-2xl bg-card p-1 shadow-sm"
      style={{ gridTemplateColumns: `repeat(${tabs.length}, minmax(0, 1fr))` }}
    >
      {tabs.map((tab) => (
        <Link
          replace
          scroll={false}
          key={tab.key}
          href={tab.href}
          prefetch={false}
          aria-current={tab.key === active ? "page" : undefined}
          className={`flex min-h-10 items-center justify-center truncate rounded-xl px-1.5 text-[13px] ${
            tab.key === active ? "bg-accent font-semibold text-accent-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
