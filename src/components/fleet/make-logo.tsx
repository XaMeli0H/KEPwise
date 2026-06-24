// src/components/fleet/make-logo.tsx
// Моно-значки автопроизводителей. Стилизованные силуэты эмблем (наша отрисовка),
// одноцветные через currentColor — подкрашиваются под тему. Для марок без
// геометрического значка — буквенная монограмма. Никогда не ломает раскладку.

/** Нормализация названия марки в slug: «Mercedes-Benz»→mercedes, «Citroën»→citroen. */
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

function monogram(make: string): string {
  const cleaned = make.trim().replace(/[-\s]+/g, " ");
  const parts = cleaned.split(" ").filter(Boolean);
  const letters =
    parts.length >= 2
      ? (parts[0][0] ?? "") + (parts[1][0] ?? "")
      : cleaned.slice(0, 2);
  return letters.toUpperCase() || "?";
}

// Геометрические значки (viewBox 0 0 24 24). currentColor наследует цвет текста.
const GLYPHS: Record<string, React.ReactNode> = {
  mercedes: (
    <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
      <circle cx="12" cy="12" r="9.2" />
      <path d="M12 12V2.8M12 12l7.96 4.6M12 12l-7.96 4.6" />
    </g>
  ),
  vw: (
    <g fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinejoin="round" strokeLinecap="round">
      <circle cx="12" cy="12" r="9.2" />
      <path d="M5.5 7.5l2.4 6 1.7-4 1.7 4M11.3 9.5l2.4 6 1.6-3.5 1.6 3.5 2.4-6" />
    </g>
  ),
  renault: (
    <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round">
      <path d="M12 2.5 19 12l-7 9.5L5 12z" />
      <path d="M12 6.5 16 12l-4 5.5L8 12z" />
    </g>
  ),
  citroen: (
    <g fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
      <path d="M5 12.5 12 7l7 5.5" />
      <path d="M5 17 12 11.5 19 17" />
    </g>
  ),
  toyota: (
    <g fill="none" stroke="currentColor" strokeWidth="1.5">
      <ellipse cx="12" cy="12" rx="9.2" ry="5.4" />
      <ellipse cx="12" cy="11" rx="3.4" ry="6.4" />
      <ellipse cx="12" cy="14.6" rx="6.2" ry="2.6" />
    </g>
  ),
  opel: (
    <g fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
      <circle cx="12" cy="12" r="9.2" />
      <path d="M4 13.2h7l-1.4-2.4H20" />
    </g>
  ),
  nissan: (
    <g fill="none" stroke="currentColor" strokeWidth="1.6">
      <circle cx="12" cy="12" r="9.2" />
      <path d="M3 12h18" strokeWidth="2.4" />
    </g>
  ),
  ford: (
    <g fill="none" stroke="currentColor" strokeWidth="1.5">
      <ellipse cx="12" cy="12" rx="10" ry="6.4" />
      <text
        x="12"
        y="12"
        textAnchor="middle"
        dominantBaseline="central"
        fontSize="7"
        fontStyle="italic"
        fontWeight="700"
        fill="currentColor"
        stroke="none"
        fontFamily="Georgia, 'Times New Roman', serif"
      >
        Ford
      </text>
    </g>
  ),
};

export function MakeLogo({
  make,
  className = "size-9",
}: {
  make: string | null | undefined;
  className?: string;
}) {
  const slug = makeSlug(make);
  const glyph = GLYPHS[slug];

  if (glyph) {
    return (
      <svg
        viewBox="0 0 24 24"
        className={className}
        role="img"
        aria-label={make ?? undefined}
      >
        {glyph}
      </svg>
    );
  }

  // Фолбэк — буквенная монограмма в круглом бейдже.
  return (
    <span
      className={`flex items-center justify-center rounded-full border border-muted-foreground/40 text-xs font-bold leading-none ${className}`}
      role="img"
      aria-label={make ?? undefined}
    >
      {monogram(make ?? "")}
    </span>
  );
}
