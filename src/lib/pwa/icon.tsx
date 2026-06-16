// Placeholder app-icon mark for next/og ImageResponse.
// Full-bleed dark square with a white "K". Replace with a real logo later by
// swapping this markup (or pointing the manifest at a PNG).
// `glyphScale` shrinks the letter for maskable icons so it stays inside Android's
// adaptive-icon safe zone (center ~80%); the dark background still bleeds full.
export function IconMark({
  size,
  glyphScale = 0.5,
}: {
  size: number;
  glyphScale?: number;
}) {
  return (
    <div
      style={{
        display: "flex",
        width: "100%",
        height: "100%",
        alignItems: "center",
        justifyContent: "center",
        background: "#0f172a",
        color: "#ffffff",
        fontSize: Math.round(size * glyphScale),
        fontWeight: 700,
        fontFamily: "sans-serif",
      }}
    >
      K
    </div>
  );
}
