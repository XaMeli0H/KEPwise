import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/locales";
import { landingFor } from "./copy";
import { jsonLdHtml, landingMetadata, publicPageMetadata, siteJsonLd } from "./metadata";

describe("метаданные языковой версии лендинга", () => {
  it("у каждой версии свой canonical и полный набор hreflang с x-default", () => {
    for (const l of LOCALES) {
      const m = landingMetadata(l);
      expect(m.alternates?.canonical).toBe(`/${l}`);
      expect(m.alternates?.languages).toEqual({
        de: "/de",
        ru: "/ru",
        ro: "/ro",
        en: "/en",
        tr: "/tr",
        pl: "/pl",
        "x-default": "/",
      });
      expect(m.title).toBe(landingFor(l).meta.title);
      expect(m.description).toBe(landingFor(l).meta.description);
    }
  });

  it("Open Graph — своей версии и целиком: адрес, язык, сайт, тип", () => {
    const ru = landingMetadata("ru").openGraph as Record<string, unknown>;
    expect(ru.url).toBe("/ru");
    expect(ru.locale).toBe("ru_RU");
    expect(ru.siteName).toBe("KEPwise");
    expect(ru.type).toBe("website");
    expect(ru.alternateLocale).toEqual(["de_DE", "ro_RO", "en_GB", "tr_TR", "pl_PL"]);
    expect(ru.description).toBe(landingFor("ru").meta.description);
  });

  // Ревью 24.11: `opengraph-image.tsx` лежит в корне, а Next подмешивает файловую
  // картинку только страницам своего каталога — без явного `images` ссылка на
  // /de или /ru в WhatsApp приходит без картинки.
  it("картинка карточки задана явно — и для Open Graph, и для Twitter", () => {
    for (const l of LOCALES) {
      const m = landingMetadata(l);
      const og = (m.openGraph as { images: { url: string; width: number; height: number; alt: string }[] }).images;
      expect(og).toHaveLength(1);
      expect(og[0]).toMatchObject({ url: "/opengraph-image", width: 1200, height: 630 });
      expect(og[0].alt).toContain("KEPwise");
      const tw = (m.twitter as { card: string; images: { url: string }[] });
      expect(tw.card).toBe("summary_large_image");
      expect(tw.images[0].url).toBe("/opengraph-image");
    }
  });
});

describe("JSON-LD сайта", () => {
  const app = (locale: Parameters<typeof siteJsonLd>[0]) =>
    siteJsonLd(locale)["@graph"].find((n) => n["@type"] === "SoftwareApplication") as Record<string, unknown>;

  it("на языковой версии — описание, язык и адрес этой версии", () => {
    for (const l of LOCALES) {
      expect(app(l).description).toBe(landingFor(l).meta.description);
      expect(app(l).inLanguage).toBe(l);
      expect(String(app(l).url).endsWith(`/${l}`)).toBe(true);
    }
    expect(app("pl").description).not.toBe(app("de").description);
  });

  it("на остальных страницах — немецкое описание и адрес сайта, как раньше", () => {
    expect(app(null).inLanguage).toBe("de");
    expect(String(app(null).description)).toContain("Subunternehmer in der Paketlogistik");
    expect(String(app(null).url)).not.toMatch(/\/(de|ru|ro|en|tr|pl)$/);
  });

  it("платформы названы: веб, устройства Apple и Windows, со ссылками установки", () => {
    expect(app("de").operatingSystem).toBe("Web, iOS, iPadOS, macOS, Windows");
    expect(String(app("de").installUrl)).toContain("apps.apple.com");
    expect(String(app("de").downloadUrl).endsWith("/download/windows")).toBe(true);
    // Цены в разметке нет, пока её нет на сайте.
    expect(app("de").offers).toBeUndefined();
  });

  it("граф остаётся разбираемым JSON и называет все шесть языков сайта", () => {
    const parsed = JSON.parse(JSON.stringify(siteJsonLd("tr")));
    expect(parsed["@context"]).toBe("https://schema.org");
    expect(parsed["@graph"].find((n: { "@type": string }) => n["@type"] === "WebSite").inLanguage).toEqual(LOCALES);
  });
});

describe("метаданные юридических страниц", () => {
  it("canonical и og:url — собственный адрес страницы, а не корень", () => {
    const m = publicPageMetadata({ title: "Impressum — KEPwise", description: "Anbieterkennzeichnung.", path: "/impressum" });
    expect(m.alternates?.canonical).toBe("/impressum");
    const og = m.openGraph as Record<string, unknown>;
    expect(og.url).toBe("/impressum");
    expect(og.locale).toBe("de_DE");
    expect(og.siteName).toBe("KEPwise");
    expect((og.images as { url: string }[])[0].url).toBe("/opengraph-image");
    // Юридические страницы — только на немецком: hreflang им не положен.
    expect(m.alternates?.languages).toBeUndefined();
  });
});

describe("текст для тега JSON-LD", () => {
  it("закрывающий тег внутри строки не обрывает script, а JSON остаётся тем же", () => {
    const data = { text: "a </script><b>x</b>" };
    const html = jsonLdHtml(data);
    expect(html).not.toContain("<");
    expect(JSON.parse(html)).toEqual(data);
  });
});
