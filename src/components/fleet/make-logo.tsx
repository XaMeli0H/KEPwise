// src/components/fleet/make-logo.tsx
// Цветные логотипы автопроизводителей (PNG в public/brand, из открытого набора
// car-logos-dataset). Рендерятся на белом чипе, чтобы логотип читался на любой
// теме. Для марок без логотипа — буквенная монограмма.

import { canonicalMake, splitMake } from "@/lib/fleet/make-normalize";

/**
 * Нормализация названия марки в slug. Сначала общий нормализатор: «MB Sprinter»,
 * «VW T6», «MAN TGE» — это марка с моделью в одном поле, и логотип должен
 * найтись без правки данных (миграция 136 чинит уже заведённое, но новое
 * написание может прийти снова).
 */
export function makeSlug(make: string | null | undefined): string {
  const raw = (canonicalMake(make) ?? splitMake(make ?? "").make ?? "").toLowerCase().trim();
  if (!raw) return "";
  if (raw.includes("mercedes")) return "mercedes";
  if (raw.includes("volkswagen") || raw === "vw") return "vw";
  if (raw.includes("citro")) return "citroen";
  if (raw.includes("peugeot")) return "peugeot";
  if (raw.includes("renault")) return "renault";
  if (raw.includes("ford")) return "ford";
  if (raw.includes("fiat")) return "fiat";
  if (raw.includes("opel")) return "opel";
  if (raw.includes("toyota")) return "toyota";
  if (raw.includes("nissan")) return "nissan";
  if (raw.includes("iveco")) return "iveco";
  if (raw.includes("maxus")) return "maxus";
  if (raw.startsWith("man")) return "man";
  return raw.replace(/[^a-z0-9]+/g, "");
}

// slug → файл логотипа (с расширением) в public/brand.
// Mercedes — чистая звезда-эмблема (SVG, без надписи); остальные — цветные PNG.
const LOGO_FILE: Record<string, string> = {
  mercedes: "mercedes-benz.svg",
  vw: "volkswagen.svg",
  ford: "ford.png",
  fiat: "fiat.png",
  renault: "renault.png",
  peugeot: "peugeot.png",
  citroen: "citroen.png",
  opel: "opel.png",
  man: "man.svg",
  iveco: "iveco.png",
  toyota: "toyota.svg",
  nissan: "nissan.svg",
  maxus: "maxus.png",
};

// Пер-марочная подгонка визуального веса (вордмарки крупнее, тонкие эмблемы мельче),
// чтобы при выравнивании по высоте все смотрелись в одном масштабе. Подобрано глазом.
// Логотип всегда вписан в ФИКСИРОВАННЫЙ бокс (см. call-sites), поэтому ширина
// колонки одинакова и названия марок выстраиваются в линию. Здесь — лишь лёгкая
// подгонка «воздуха» для тонких/мелких эмблем, чтобы они не казались крошечными.
const LOGO_SCALE: Record<string, number> = {
  opel: 1.12,
  peugeot: 1.08,
  maxus: 1.12,
  nissan: 1.06,
};

function monogram(make: string): string {
  const cleaned = make.trim().replace(/[-\s]+/g, " ");
  const parts = cleaned.split(" ").filter(Boolean);
  const letters =
    parts.length >= 2 ? (parts[0][0] ?? "") + (parts[1][0] ?? "") : cleaned.slice(0, 2);
  return letters.toUpperCase() || "?";
}

export function MakeLogo({
  make,
  className = "h-10 max-w-28",
}: {
  make: string | null | undefined;
  /** Задаёт ВЫСОТУ (например h-10) — ширина авто. Так все марки выглядят в одном
   *  масштабе независимо от пропорций исходника (узкие эмблемы и широкие вордмарки). */
  className?: string;
}) {
  const slug = makeSlug(make);
  const file = LOGO_FILE[slug];

  if (file) {
    const scale = LOGO_SCALE[slug];
    return (
      // eslint-disable-next-line @next/next/no-img-element
      <img
        src={`/brand/${file}`}
        alt={make ?? ""}
        className={`w-auto shrink-0 object-contain ${className}`}
        style={scale ? { transform: `scale(${scale})` } : undefined}
        loading="lazy"
      />
    );
  }

  return (
    <span
      className={`flex aspect-square shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 text-xs font-bold leading-none ${className}`}
      role="img"
      aria-label={make ?? undefined}
    >
      {monogram(make ?? "")}
    </span>
  );
}
