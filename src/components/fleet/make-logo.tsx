// src/components/fleet/make-logo.tsx
// Цветные логотипы автопроизводителей (PNG в public/brand, из открытого набора
// car-logos-dataset). Рендерятся на белом чипе, чтобы логотип читался на любой
// теме. Для марок без логотипа — буквенная монограмма.

/** Нормализация названия марки в slug. */
export function makeSlug(make: string | null | undefined): string {
  const raw = (make ?? "").toLowerCase().trim();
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

// slug → имя файла логотипа в public/brand.
const LOGO_FILE: Record<string, string> = {
  mercedes: "mercedes-benz",
  vw: "volkswagen",
  ford: "ford",
  fiat: "fiat",
  renault: "renault",
  peugeot: "peugeot",
  citroen: "citroen",
  opel: "opel",
  man: "man",
  iveco: "iveco",
  toyota: "toyota",
  nissan: "nissan",
  maxus: "maxus",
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
  className = "size-9",
}: {
  make: string | null | undefined;
  className?: string;
}) {
  const file = LOGO_FILE[makeSlug(make)];

  if (file) {
    return (
      <span
        className={`flex shrink-0 items-center justify-center overflow-hidden rounded-lg bg-white p-1 shadow-sm ${className}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img
          src={`/brand/${file}.png`}
          alt={make ?? ""}
          className="h-full w-full object-contain"
          loading="lazy"
        />
      </span>
    );
  }

  return (
    <span
      className={`flex shrink-0 items-center justify-center rounded-full border border-muted-foreground/40 text-xs font-bold leading-none ${className}`}
      role="img"
      aria-label={make ?? undefined}
    >
      {monogram(make ?? "")}
    </span>
  );
}
