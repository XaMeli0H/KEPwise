"use client";

// Переключатель разделов KEPgeo: карта · события · зоны · отчёты · журнал
// (стыки 26.09 — события и журнал команд стали вкладками, а не тупиками).
// Ссылки, не состояние: каждый раздел — своя страница со своим гардом.
import Link from "next/link";
import { useI18n } from "@/lib/i18n/context";

export type KepgeoTab = "map" | "events" | "zones" | "reports" | "journal";

const TABS: { key: KepgeoTab; href: string; label: string }[] = [
  { key: "map", href: "/kepgeo", label: "kgTabMap" },
  { key: "events", href: "/kepgeo/events", label: "kgEventsTitle" },
  { key: "zones", href: "/kepgeo/zones", label: "kgTabZones" },
  { key: "reports", href: "/kepgeo/reports", label: "kgTabReports" },
  { key: "journal", href: "/kepgeo/journal", label: "kgTabJournal" },
];

export function KepgeoTabs({ current }: { current: KepgeoTab }) {
  const { t } = useI18n();
  return (
    <nav className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]" aria-label="KEPgeo">
      {TABS.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          prefetch={false}
          aria-current={tab.key === current ? "page" : undefined}
          className={`shrink-0 rounded-full border px-3 py-1.5 text-[13px] ${
            tab.key === current ? "border-accent/60 bg-accent/20 text-foreground" : "border-transparent bg-foreground/[0.07] text-muted-foreground"
          }`}
        >
          {t(tab.label)}
        </Link>
      ))}
    </nav>
  );
}
