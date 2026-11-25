import { beforeEach, describe, expect, it, vi } from "vitest";

let host = "kepwise.de";
vi.mock("next/headers", () => ({
  headers: async () => new Headers({ host }),
}));

const { default: sitemap } = await import("./sitemap");

// Карта сайта после языковых адресов (спек 2026-11-24-site-locale-urls).
describe("sitemap", () => {
  beforeEach(() => {
    host = "kepwise.de";
    vi.unstubAllEnvs();
  });

  it("шесть языковых версий лендинга, у каждой — все версии и x-default на корень", async () => {
    const entries = await sitemap();
    const urls = entries.map((e) => e.url);
    for (const l of ["de", "ru", "ro", "en", "tr", "pl"]) {
      const entry = entries.find((e) => e.url === `https://kepwise.de/${l}`);
      expect(entry, l).toBeDefined();
      expect(entry?.alternates?.languages).toEqual({
        de: "https://kepwise.de/de",
        ru: "https://kepwise.de/ru",
        ro: "https://kepwise.de/ro",
        en: "https://kepwise.de/en",
        tr: "https://kepwise.de/tr",
        pl: "https://kepwise.de/pl",
        "x-default": "https://kepwise.de/",
      });
    }
    // Корень перенаправляет — в карте его нет.
    expect(urls).not.toContain("https://kepwise.de");
    expect(urls).not.toContain("https://kepwise.de/");
    expect(urls).toContain("https://kepwise.de/login");
    expect(urls).toContain("https://kepwise.de/impressum");
  });

  it("страницы под запросы стоят в карте со своими языковыми версиями и датой", async () => {
    const entries = await sitemap();
    const entry = entries.find((e) => e.url === "https://kepwise.de/de/eintragung-bundesnetzagentur");
    expect(entry).toBeDefined();
    expect(entry?.alternates?.languages?.de).toBe("https://kepwise.de/de/eintragung-bundesnetzagentur");
    expect(String(entry?.lastModified)).toMatch(/^\d{4}-\d{2}-\d{2}$/);
  });

  it("админский хост — пустая карта", async () => {
    vi.stubEnv("ADMIN_HOST", "admin.kepwise.de");
    host = "admin.kepwise.de";
    expect(await sitemap()).toEqual([]);
  });
});
