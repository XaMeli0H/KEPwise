import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Keep visited route segments warm in the client Router Cache, so navigating
    // back to a section within the window is instant (no server round-trip).
    // Writes still bust it via revalidatePath() in the server actions, so data
    // stays fresh after add/edit/delete.
    staleTimes: { dynamic: 30, static: 180 },
    // Файлы через server actions не гоняем (фото — напрямую в Storage);
    // 2mb — страховка для длинного текста и множества полей формы.
    serverActions: { bodySizeLimit: "2mb" },
  },
  async headers() {
    return [
      {
        // Baseline security headers for every response. A full CSP (script-src
        // etc.) is deferred: Turnstile/Supabase/Next inline scripts need careful
        // allowlisting; frame-ancestors alone already blocks clickjacking.
        source: "/:path*",
        headers: [
          { key: "Content-Security-Policy", value: "frame-ancestors 'none'" },
          { key: "X-Frame-Options", value: "DENY" },
          { key: "X-Content-Type-Options", value: "nosniff" },
          { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
          {
            key: "Permissions-Policy",
            value: "camera=(), microphone=(), geolocation=()",
          },
        ],
      },
      {
        source: "/sw.js",
        headers: [
          {
            key: "Content-Type",
            value: "application/javascript; charset=utf-8",
          },
          {
            key: "Cache-Control",
            value: "no-cache, no-store, must-revalidate",
          },
        ],
      },
    ];
  },
};

export default nextConfig;
