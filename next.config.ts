import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    // Keep visited route segments warm in the client Router Cache, so navigating
    // back to a section within the window is instant (no server round-trip).
    // Writes still bust it via revalidatePath() in the server actions, so data
    // stays fresh after add/edit/delete.
    staleTimes: { dynamic: 30, static: 180 },
  },
  async headers() {
    return [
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
