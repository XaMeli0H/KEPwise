// Адрес сайта по умолчанию и закрытые для краулеров разделы (ночной прогон 27.09).
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it, vi, afterEach } from "vitest";

afterEach(() => {
  vi.unstubAllEnvs();
  vi.resetModules();
});

describe("siteUrl", () => {
  it("без переменной — прод-домен kepwise.de, а не старый vercel.app", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", undefined as unknown as string);
    const { siteUrl } = await import("./site");
    expect(siteUrl).toBe("https://kepwise.de");
  });

  it("переменная окружения главнее", async () => {
    vi.stubEnv("NEXT_PUBLIC_SITE_URL", "https://preview.example");
    const { siteUrl } = await import("./site");
    expect(siteUrl).toBe("https://preview.example");
  });
});

describe("robots: закрытые разделы", () => {
  it("каждый раздел приложения закрыт для краулеров", async () => {
    const { APP_SECTIONS } = await import("./site");
    const appDir = join(process.cwd(), "src/app/(app)");
    const sections = readdirSync(appDir, { withFileTypes: true })
      .filter((d) => d.isDirectory() && !d.name.startsWith("(") && !d.name.startsWith("["))
      .map((d) => `/${d.name}`);
    expect(sections.length).toBeGreaterThan(10);
    // Короткий раздел (`/i`) записан со слэшем: иначе robots закрыл бы всё, что
    // начинается так же (`/impressum`).
    const missing = sections.filter((s) => !APP_SECTIONS.includes(s) && !APP_SECTIONS.includes(`${s}/`));
    expect(missing, `добавь в APP_SECTIONS (src/lib/site.ts): ${missing.join(", ")}`).toEqual([]);
    // Служебное без сессии — тоже.
    for (const s of ["/api/", "/auth/", "/offline", "/not-here"]) expect(APP_SECTIONS).toContain(s);
  });
});
