import { ImageResponse } from "next/og";

export const alt =
  "KEPwise — Schluss mit dem Chaos: Fuhrpark, Fahrer und Touren — alles in einer App.";
export const size = { width: 1200, height: 630 };
export const contentType = "image/png";

export default function OpenGraphImage() {
  return new ImageResponse(
    (
      <div
        style={{
          display: "flex",
          width: "100%",
          height: "100%",
          flexDirection: "column",
          alignItems: "center",
          justifyContent: "center",
          background: "linear-gradient(135deg, #020617 0%, #0f172a 55%, #1e3a8a 130%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", fontSize: 132, fontWeight: 700, letterSpacing: -4 }}>
          KEPwise
        </div>
        <div style={{ display: "flex", marginTop: 24, fontSize: 44, color: "#94a3b8" }}>
          Schluss mit dem Chaos:
        </div>
        <div style={{ display: "flex", marginTop: 12, fontSize: 40, color: "#e2e8f0" }}>
          Fuhrpark, Fahrer und Touren — alles in einer App.
        </div>
      </div>
    ),
    { ...size },
  );
}
