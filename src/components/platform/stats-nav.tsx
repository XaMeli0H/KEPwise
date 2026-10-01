"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";

// Два раздела вместо пяти (решение владельца 13.09): «Люди» — онлайн, пик,
// аккаунты; «Компании» — активность по компаниям и кнопки. Лента человека за
// день (/platform/stats/people) — не вкладка, а переход по имени. Вкладки
// заменяют адрес (01.10): «назад» — на прежний экран, а не на прежнюю вкладку.
const TABS: [href: string, key: "statsPeopleTab" | "statsCompanies"][] = [
  ["/platform/stats", "statsPeopleTab"],
  ["/platform/stats/companies", "statsCompanies"],
];

export function StatsNav() {
  const { t } = useI18n();
  const pathname = usePathname();
  return (
    <nav className="grid grid-cols-2 gap-1 rounded-2xl bg-card p-1 shadow-sm" aria-label={t("statsTitle")}>
      {TABS.map(([href, key]) => {
        const active = pathname === href;
        return (
          <Link
            replace
            scroll={false}
            key={href}
            href={href}
            className={`flex min-h-10 items-center justify-center rounded-xl px-3 text-sm font-medium ${active ? "bg-accent text-accent-foreground" : "text-foreground hover:bg-muted"}`}
          >
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}
