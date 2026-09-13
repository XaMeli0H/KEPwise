// Знак приложения для next/og ImageResponse: иконки PWA, apple-touch, favicon-
// роуты. Геометрия — из поставки логотипа 13.09 (kepwise-logo/NEW, mark-*.svg):
// стебель и «стрелки» K белые, точка синяя, фон navy. `glyphScale` сжимает знак
// для maskable-иконок (безопасная зона Android ~80 %), фон заливается целиком.
export function IconMark({
  size,
  glyphScale = 0.78,
}: {
  size: number;
  glyphScale?: number;
}) {
  const glyph = Math.round(size * glyphScale);
  return (
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background: "#0f1b35",
      }}
    >
      <svg width={glyph} height={glyph} viewBox="0 0 512 512">
        <rect x="126" y="140" width="44" height="236" fill="#ffffff" />
        <polygon points="170,235 256,140 310,140 212,256 314,376 256,376 170,278" fill="#ffffff" />
        <circle cx="392" cy="144" r="48" fill="#2563eb" />
      </svg>
    </div>
  );
}
