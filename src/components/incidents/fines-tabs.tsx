import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";

/**
 * Переключатель внутри «Штрафов» (29.09, владелец): список и сводка по
 * водителям — один раздел, а не две карточки в хабе «ДТП и штрафы». Ссылками,
 * а не состоянием: вкладка живёт в адресе, работает без JS и «назад» ведёт туда же.
 */
export function FinesTabs({ locale, active }: { locale: Locale; active: "list" | "by-driver" }) {
  const tabs = [
    { key: "list", href: "/incidents/fines", label: t(locale, "fineTabList") },
    { key: "by-driver", href: "/incidents/fines/by-driver", label: t(locale, "fineTabByDriver") },
  ] as const;
  return (
    <nav className="grid grid-cols-2 gap-1 rounded-xl bg-muted p-1" aria-label={t(locale, "incFines")}>
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === active ? "page" : undefined}
          className={`flex min-h-10 items-center justify-center rounded-lg px-3 text-sm font-medium ${
            tab.key === active ? "bg-card text-foreground shadow-sm" : "text-muted-foreground"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
