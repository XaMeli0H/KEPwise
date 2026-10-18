"use client";

// «Hauptstandort» = вся фирма (12.10), но раздел на этой странице пока считает одну локацию —
// головную. Без этой строки человек решил бы, что у всей фирмы здесь пусто. Кнопки ведут в
// тот же раздел другой локации (`/locations/open` меняет локацию — обычной ссылкой, не <Link>).
// Разделы переводятся на всю фирму по одному; переведённый убирают из списка ниже.
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { locationsOpenHref } from "@/lib/auth/scope";

/** Разделы, которые читают одну локацию (и в виде «вся фирма» — только головную). */
const ONE_LOCATION_SECTIONS = [
  "/tourenplanung",
  "/daily",
  "/scheduling",
  "/worktime",
  "/incidents",
  "/insurance",
  "/inspection",
  "/complaints",
  "/warenschaden",
  "/compliance-management",
  "/maintenance",
  "/kepgeo",
  "/import",
  "/fleet/usage",
  // Реестр карт и передачи читают одну локацию (заправки и аудит рядом — на фирму).
  "/cards",
];

/** Раздел одной локации, к которому относится адрес, или null. */
export function oneLocationSection(pathname: string): string | null {
  return ONE_LOCATION_SECTIONS.find((p) => pathname === p || pathname.startsWith(`${p}/`)) ?? null;
}

export function HeadOnlyNote({ headName, others }: { headName: string; others: { id: string; label: string }[] }) {
  const { tf } = useI18n();
  const pathname = usePathname() ?? "";
  // Кнопка ведёт в НАЧАЛО раздела, а не на тот же адрес: запись (полис, штраф, карта) живёт в
  // одной локации, и её id в другой дал бы «не найдено» при уже сменённой локации (решение
  // U1.4 от 08.10 — так же режет путь переключатель в шапке).
  const section = oneLocationSection(pathname);
  if (others.length === 0 || !section) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
      <span>{tf("companyViewHeadOnly", { name: headName })}</span>
      {others.map((d) => (
        <a
          key={d.id}
          href={locationsOpenHref(d.id, section)}
          className="inline-flex min-h-9 items-center rounded-full border border-border px-3 text-sm font-medium text-accent"
        >
          {d.label}
        </a>
      ))}
    </div>
  );
}
