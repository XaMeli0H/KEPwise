import Link from "next/link";
import { t, type Locale } from "@/lib/i18n/messages";

/**
 * Переключатель внутри «Штрафов» (29.09, владелец): список и сводка по
 * водителям — один раздел, а не две карточки в хабе «ДТП и штрафы». Ссылками,
 * а не состоянием: вкладка живёт в адресе и работает без JS. Адрес вкладка
 * заменяет (решение владельца 01.10): «назад» ведёт на прежний экран, а не на
 * прежнюю вкладку.
 */
export function FinesTabs({
  locale,
  active,
  section = "fines",
}: {
  locale: Locale;
  active: "list" | "by-driver";
  /** Тот же переключатель у ДТП (30.09, владелец: «так же, как в штрафах»). */
  section?: "fines" | "accidents";
}) {
  const base = `/incidents/${section}`;
  const tabs = [
    { key: "list", href: base, label: t(locale, "fineTabList") },
    { key: "by-driver", href: `${base}/by-driver`, label: t(locale, "fineTabByDriver") },
  ] as const;
  return (
    // Тот же сегмент, что у вкладок «Команды» (30.09, владелец: «под наше приложение»).
    <nav className="grid grid-cols-2 gap-1 rounded-2xl bg-card p-1 shadow-sm" aria-label={t(locale, section === "fines" ? "incFines" : "incAccidents")}>
      {tabs.map((tab) => (
        <Link
          replace
          scroll={false}
          key={tab.key}
          href={tab.href}
          aria-current={tab.key === active ? "page" : undefined}
          className={`flex min-h-10 items-center justify-center truncate rounded-xl px-2 text-[13px] ${
            tab.key === active ? "bg-accent font-semibold text-accent-foreground" : "text-muted-foreground hover:text-foreground"
          }`}
        >
          {tab.label}
        </Link>
      ))}
    </nav>
  );
}
