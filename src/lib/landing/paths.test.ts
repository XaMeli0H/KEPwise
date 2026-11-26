import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { LOCALES } from "@/lib/i18n/locales";
import { APP_SECTIONS } from "@/lib/site";
import {
  LANDING_PATHS,
  landingAlternates,
  landingLocaleFromHeader,
  landingLocaleOf,
  landingPath,
  landingRedirectPath,
  OG_LOCALE,
} from "./paths";

describe("языковые адреса лендинга", () => {
  it("у каждого языка свой адрес, у немецкого тоже", () => {
    expect(LOCALES.map(landingPath)).toEqual(["/de", "/ru", "/ro", "/en", "/tr", "/pl"]);
    expect(LANDING_PATHS).toEqual(["/de", "/ru", "/ro", "/en", "/tr", "/pl"]);
  });

  it("язык по адресу — по первому сегменту; чужое и «/» — null", () => {
    expect(landingLocaleOf("/ru")).toBe("ru");
    expect(landingLocaleOf("/de")).toBe("de");
    // Страницы под запросы (цель 4) лягут под языковой адрес.
    expect(landingLocaleOf("/pl/gls-subunternehmer")).toBe("pl");
    expect(landingLocaleOf("/")).toBeNull();
    expect(landingLocaleOf("/xx")).toBeNull();
    // Раздел приложения, начинающийся с тех же букв, — не языковой адрес.
    expect(landingLocaleOf("/reports")).toBeNull();
    expect(landingLocaleOf("/tr-TR")).toBeNull();
    expect(landingLocaleOf("/RU")).toBeNull();
  });

  it("язык из заголовка запроса — только из списка языков", () => {
    expect(landingLocaleFromHeader("tr")).toBe("tr");
    expect(landingLocaleFromHeader("de")).toBe("de");
    expect(landingLocaleFromHeader("xx")).toBeNull();
    expect(landingLocaleFromHeader('"><script>')).toBeNull();
    expect(landingLocaleFromHeader(null)).toBeNull();
    expect(landingLocaleFromHeader("")).toBeNull();
  });

  it("с «/»: кука сильнее браузера, без обоих — немецкий", () => {
    expect(landingRedirectPath({ cookieLocale: "ru", acceptLanguage: "de-DE,de;q=0.9" })).toBe("/ru");
    expect(landingRedirectPath({ cookieLocale: "de", acceptLanguage: "ru-RU,ru;q=0.9" })).toBe("/de");
    expect(landingRedirectPath({ cookieLocale: null, acceptLanguage: "pl-PL,pl;q=0.9,en;q=0.8" })).toBe("/pl");
    // Поисковик: ни куки, ни языка браузера.
    expect(landingRedirectPath({ cookieLocale: undefined, acceptLanguage: null })).toBe("/de");
    // Мусор в куке и неподдерживаемый язык браузера — немецкий.
    expect(landingRedirectPath({ cookieLocale: "xx", acceptLanguage: "fr-FR,fr;q=0.9" })).toBe("/de");
  });

  it("hreflang: шесть версий и x-default на перенаправляющий корень", () => {
    expect(landingAlternates()).toEqual({
      de: "/de",
      ru: "/ru",
      ro: "/ro",
      en: "/en",
      tr: "/tr",
      pl: "/pl",
      "x-default": "/",
    });
  });

  it("og:locale есть у каждого языка", () => {
    for (const l of LOCALES) expect(OG_LOCALE[l]).toMatch(/^[a-z]{2}_[A-Z]{2}$/);
  });

  // Страница языка — отдельный файл `src/app/<язык>/page.tsx` (не `[locale]`).
  // Седьмой язык в LOCALES без такого файла остался бы без адреса: «/» увёл бы
  // на него посетителя, а там — «не найдено».
  it("у каждого языка есть страница, и она рисует свой язык", () => {
    for (const l of LOCALES) {
      const file = join(process.cwd(), "src/app", l, "page.tsx");
      expect(existsSync(file), `нет ${file}`).toBe(true);
      const text = readFileSync(file, "utf8");
      expect(text).toContain(`landingMetadata("${l}")`);
      expect(text).toContain(`<LandingPage locale="${l}" />`);
    }
  });

  // `proxy.ts` открывает без сессии ВСЁ под шестью языковыми адресами (совпадение по
  // началу пути). Сегодня там только лендинг и страницы тем — без данных фирм. Новый
  // файл под `src/app/<язык>/` (страница, `route.ts`, действие) стал бы публичным молча:
  // гостю его отдал бы и proxy, и правило хоста на клиентском домене. Добавляешь файл —
  // убедись, что в нём нет ничего не для всех, и впиши его сюда (проверка безопасности 25.11).
  it("под языковым адресом лежат только лендинг и страницы тем", () => {
    const ALLOWED = new Set(["page.tsx", "[topic]/page.tsx"]);
    for (const l of LOCALES) {
      const dir = join(process.cwd(), "src/app", l);
      // `.DS_Store` кладёт Finder, стоит открыть папку на Mac: это не страница, а без
      // исключения шлагбаум `pre-push` краснел бы на машине владельца при зелёном CI.
      const files = readdirSync(dir, { recursive: true, withFileTypes: true })
        .filter((e) => e.isFile() && e.name !== ".DS_Store")
        .map((e) => join(e.parentPath, e.name).slice(dir.length + 1).split("\\").join("/"));
      expect(files.length, l).toBeGreaterThan(0);
      for (const f of files) expect(ALLOWED.has(f), `src/app/${l}/${f} открыт без сессии — нет в списке разрешённых`).toBe(true);
    }
  });

  // robots.txt: `Disallow` сравнивает по началу строки. Раздел приложения с именем,
  // с которого начинается языковой адрес («/pl», «/ru/…»), закрыл бы этот язык от
  // поисковиков молча — так «/i» без слэша закрыл бы /impressum.
  it("ни один закрытый раздел приложения не закрывает языковой адрес", () => {
    for (const path of LANDING_PATHS) {
      const hit = APP_SECTIONS.filter((s) => path.startsWith(s) || `${path}/`.startsWith(s));
      expect(hit, `${path} закрыт правилом robots`).toEqual([]);
    }
  });
});
