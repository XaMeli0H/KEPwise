import { ImageResponse } from "next/og";

// OG-превью для мессенджеров и соцсетей: надпись KEPwise с синей точкой из
// поставки логотипа NEW2 (13.09) на navy-фоне. Знак «K» по README поставки —
// только для иконок приложения. Шрифт системный: Geist в next/og не подключён,
// а превью рисуется один раз и кэшируется.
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
          background: "linear-gradient(135deg, #0a1329 0%, #0f1b35 55%, #1e3a8a 130%)",
          color: "#ffffff",
          fontFamily: "sans-serif",
        }}
      >
        <div style={{ display: "flex", alignItems: "baseline", fontSize: 140, letterSpacing: -5 }}>
          <span style={{ fontWeight: 800, color: "#ffffff" }}>KEP</span>
          <span style={{ fontWeight: 600, color: "#94a3b8" }}>wise</span>
          <span style={{ display: "flex", width: 34, height: 34, marginLeft: 18, borderRadius: 17, background: "#2563eb" }} />
        </div>
        <div style={{ display: "flex", marginTop: 40, fontSize: 44, color: "#94a3b8" }}>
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
