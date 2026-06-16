// Placeholder app-icon mark for next/og ImageResponse.
// Full-bleed dark square with a white "K" — safe for any/maskable/apple purposes.
// Replace with a real logo later by swapping this markup (or pointing manifest at a PNG).
export function IconMark({ size }: { size: number }) {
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
        fontSize: Math.round(size * 0.5),
        fontWeight: 700,
        fontFamily: "sans-serif",
      }}
    >
      K
    </div>
  );
}
