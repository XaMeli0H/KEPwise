"use client";

// «Hauptstandort» = вся фирма (12.10), но раздел на этой странице пока считает одну локацию —
// головную. Без этой строки человек решил бы, что у всей фирмы здесь пусто. Кнопки ведут в
// тот же раздел другой локации (`/locations/open` меняет локацию — обычной ссылкой, не <Link>),
// и только той, где у человека есть право на раздел (`closedSections`).
// Разделы переводятся на всю фирму по одному; переведённый убирают из списка
// `ONE_LOCATION_SECTIONS` (src/lib/locations/head-only-sections.ts).
import { usePathname } from "next/navigation";
import { useI18n } from "@/lib/i18n/context";
import { locationsOpenHref } from "@/lib/auth/scope";
import { oneLocationSection } from "@/lib/locations/head-only-sections";

export function HeadOnlyNote({
  headName,
  others,
}: {
  headName: string;
  /** `closed` — разделы, которые локация человеку не откроет (`closedSections`); нет — не знаем. */
  others: { id: string; label: string; closed?: string[] }[];
}) {
  const { tf } = useI18n();
  const pathname = usePathname() ?? "";
  // Кнопка ведёт в НАЧАЛО раздела, а не на тот же адрес: запись (полис, штраф, карта) живёт в
  // одной локации, и её id в другой дал бы «не найдено» при уже сменённой локации (решение
  // U1.4 от 08.10 — так же режет путь переключатель в шапке).
  const section = oneLocationSection(pathname);
  // Локация без права на этот раздел кнопки не получает: она переключила бы локацию и
  // увела домой (решения вида фирмы, мелочь 2).
  const open = section ? others.filter((d) => !d.closed?.includes(section)) : [];
  if (open.length === 0 || !section) return null;
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card px-3 py-2 text-xs text-muted-foreground">
      <span>{tf("companyViewHeadOnly", { name: headName })}</span>
      {open.map((d) => (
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
