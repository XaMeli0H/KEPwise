"use client";

// Четыре вкладки раздела «Топливо» (спек § 4.1): Аудит · Заправки · Карты · Аналитика.
// Это ссылки, а не кнопки: каждая вкладка — свой адрес, «назад» и открытие в новой вкладке
// работают. Активную определяет адрес; страницы вне /fuel (реестр карт, передачи) передают
// `active` сами — по адресу /cards/* раздел не угадать. Вид — лента-пилюля, как у вкладок KEPgeo.
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";

export type FuelTab = "audit" | "transactions" | "cards" | "analytics";

const TABS: { id: FuelTab; href: string; label: string }[] = [
  { id: "audit", href: "/fuel/audit", label: "fuelTabAudit" },
  { id: "transactions", href: "/fuel/transactions", label: "fuelTransactionsTitle" },
  { id: "cards", href: "/cards/registry", label: "fcTitle" },
  { id: "analytics", href: "/fuel/analytics", label: "fuelAnalyticsTitle" },
];

/** Вкладка по адресу. Загрузка и откат файлов (/fuel/transactions/import|statements) — внутри «Аудита». */
export function tabOfPath(pathname: string): FuelTab {
  if (pathname.startsWith("/cards")) return "cards";
  if (pathname.startsWith("/fuel/analytics")) return "analytics";
  if (pathname.startsWith("/fuel/transactions/import") || pathname.startsWith("/fuel/transactions/statements")) return "audit";
  if (pathname.startsWith("/fuel/transactions")) return "transactions";
  return "audit";
}

export function FuelTabs({ active }: { active?: FuelTab }) {
  const { t } = useI18n();
  const pathname = usePathname();
  const current = active ?? tabOfPath(pathname ?? "");
  return (
    <nav
      aria-label={t("cardsNav")}
      // Длинные подписи (de, ro) не влезают в 390 px — лента листается пальцем вбок.
      className="mb-3 flex gap-1 overflow-x-auto rounded-full bg-foreground/[0.07] p-1 [scrollbar-width:none] lg:mx-auto lg:max-w-3xl"
    >
      {TABS.map((tab) => {
        const on = tab.id === current;
        return (
          <Link
            key={tab.id}
            href={tab.href}
            aria-current={on ? "page" : undefined}
            className={`flex-auto shrink-0 whitespace-nowrap rounded-full px-3 py-1.5 text-center text-[13px] transition-colors ${
              on ? "bg-card font-semibold text-foreground shadow-sm" : "text-muted-foreground"
            }`}
          >
            {t(tab.label)}
          </Link>
        );
      })}
    </nav>
  );
}
