"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";

const TABS: [href: string, key: "statsOnline" | "statsCompanies" | "statsPeople" | "statsButtons" | "statsLoad"][] = [
  ["/platform/stats", "statsOnline"],
  ["/platform/stats/companies", "statsCompanies"],
  ["/platform/stats/people", "statsPeople"],
  ["/platform/stats/buttons", "statsButtons"],
  ["/platform/stats/load", "statsLoad"],
];

/** Вкладки статистики: онлайн, компании, человек, кнопки. */
export function StatsNav() {
  const { t } = useI18n();
  const pathname = usePathname();
  return (
    <nav className="flex flex-wrap gap-2" aria-label={t("statsTitle")}>
      {TABS.map(([href, key]) => {
        const active = pathname === href;
        return (
          <Link
            key={href}
            href={href}
            className={`min-h-9 rounded-full px-3 py-1.5 text-sm font-medium ${active ? "bg-accent text-accent-foreground" : "border border-border text-foreground hover:bg-muted"}`}
          >
            {t(key)}
          </Link>
        );
      })}
    </nav>
  );
}
