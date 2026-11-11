import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DESKTOP_MIN_WIDTH, DESKTOP_QUERY, ROOT_PATHS, SPLIT_MIN_WIDTH, SPLIT_QUERY, PAD_ATTR, PAD_MIN_WIDTH, PAD_SCRIPT, canGoBackFrom, isMobileDevice, isPadDevice, padLayoutAt, isWidePage, splitSectionOf, parentPath, upwardPath } from "./desktop";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Mobile/15E148 Safari/604.1";
const ANDROID_PHONE =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Mobile Safari/537.36";
const ANDROID_TABLET =
  "Mozilla/5.0 (Linux; Android 14; SM-X710) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";
const IPAD_DESKTOP_UA =
  "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.0 Safari/605.1.15";

const IPAD_MOBILE_TOKEN =
  "Mozilla/5.0 (iPad; CPU OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1";
const FIREFOX_ANDROID = "Mozilla/5.0 (Android 14; Mobile; rv:128.0) Gecko/128.0 Firefox/128.0";
const SAMSUNG_PHONE =
  "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-S918B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Mobile Safari/537.36";
const SAMSUNG_TABLET =
  "Mozilla/5.0 (Linux; Android 14; SAMSUNG SM-X910) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0.0.0 Safari/537.36";
const WINDOWS_CHROME =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36";

describe("константы", () => {
  it("порог и запрос согласованы", () => {
    expect(DESKTOP_MIN_WIDTH).toBe(1024);
    expect(DESKTOP_QUERY).toBe("(min-width: 1024px)");
    expect(ROOT_PATHS.has("/employees")).toBe(true);
  });
  it("колонка списка — с xl (1280), и запрос согласован с порогом", () => {
    expect(SPLIT_MIN_WIDTH).toBe(1280);
    expect(SPLIT_QUERY).toBe("(min-width: 1280px)");
    expect(SPLIT_MIN_WIDTH).toBeGreaterThan(DESKTOP_MIN_WIDTH);
  });
});

describe("canGoBackFrom", () => {
  // Спек 2026-10-11, § 4.1: /fuel и /cards только перенаправляют на «Аудит», корень раздела —
  // вкладки. Пока /fuel/audit не был корнем, «назад» поднимался на /fuel и возвращал туда же.
  it("вкладки «Топлива» — корни: «назад» не ведёт на перенаправление", () => {
    for (const tab of ["/fuel/audit", "/fuel/transactions", "/fuel/analytics", "/cards/registry"]) {
      expect(canGoBackFrom(tab, true)).toBe(false);
      expect(upwardPath(tab)).toBeNull();
    }
    expect(upwardPath("/fuel/audit/2026-09")).toBe("/fuel/audit");
    expect(upwardPath("/cards/registry/c1")).toBe("/cards/registry");
  });
  it("корневой раздел — без «назад», вложенная страница — с ним", () => {
    expect(canGoBackFrom("/employees", true)).toBe(false);
    expect(canGoBackFrom("/employees/abc", true)).toBe(true);
  });
  it("Marktzugang живёт в хабе «Инструменты»: на обзоре есть «назад», и ведёт он в хаб", () => {
    expect(ROOT_PATHS.has("/marktzugang")).toBe(false);
    expect(canGoBackFrom("/marktzugang", true)).toBe(true);
    expect(upwardPath("/marktzugang")).toBe("/tools");
    expect(upwardPath("/marktzugang/documents")).toBe("/marktzugang");
  });
  it("/workshop без права на мастерскую — «назад» нужен", () => {
    expect(canGoBackFrom("/workshop", false)).toBe(true);
    expect(canGoBackFrom("/workshop", true)).toBe(false);
  });
  it("кабинет платформы — корень, его подстраницы — с «назад»", () => {
    expect(canGoBackFrom("/platform", true)).toBe(false);
    expect(canGoBackFrom("/platform/kepgeo", true)).toBe(true);
  });
});

describe("splitSectionOf", () => {
  it("сотрудники и всё под ними", () => {
    expect(splitSectionOf("/employees")).toBe("employees");
    expect(splitSectionOf("/employees/new")).toBe("employees");
    expect(splitSectionOf("/employees/x/y")).toBe("employees");
  });
  it("автопарк, кроме /fleet/usage", () => {
    expect(splitSectionOf("/fleet")).toBe("fleet");
    expect(splitSectionOf("/fleet/abc/damage")).toBe("fleet");
    expect(splitSectionOf("/fleet/usage")).toBeNull();
    expect(splitSectionOf("/fleet/usage/2026")).toBeNull();
  });
  it("остальное — null", () => {
    expect(splitSectionOf("/fleetx")).toBeNull();
    expect(splitSectionOf("/employees-foo")).toBeNull();
    expect(splitSectionOf("/employeesx")).toBeNull();
    expect(splitSectionOf("/tools")).toBeNull();
  });
});

describe("isWidePage", () => {
  it("/fleet/usage и всё под ним", () => {
    expect(isWidePage("/fleet/usage")).toBe(true);
    expect(isWidePage("/fleet/usage/2026")).toBe(true);
    expect(isWidePage("/fleet/usage/")).toBe(true);
  });
  it("/worktime — таблица месяца, но не страница сотрудника", () => {
    expect(isWidePage("/worktime")).toBe(true);
    expect(isWidePage("/worktime/")).toBe(true);
    expect(isWidePage("/worktime/abc")).toBe(false);
    expect(isWidePage("/worktimex")).toBe(false);
  });
  it("остальное — нет", () => {
    expect(isWidePage("/fleet")).toBe(false);
    expect(isWidePage("/fleet/abc")).toBe(false);
    expect(isWidePage("/fleet/usagex")).toBe(false);
  });
});

describe("isMobileDevice", () => {
  it("Client Hint важнее UA", () => {
    expect(isMobileDevice({ chUaMobile: "?1", userAgent: null })).toBe(true);
    expect(isMobileDevice({ chUaMobile: "?0", userAgent: IPHONE })).toBe(false);
  });
  it("без Client Hint — по UA", () => {
    expect(isMobileDevice({ chUaMobile: null, userAgent: IPHONE })).toBe(true);
    expect(isMobileDevice({ chUaMobile: null, userAgent: ANDROID_PHONE })).toBe(true);
    expect(isMobileDevice({ chUaMobile: null, userAgent: ANDROID_TABLET })).toBe(false);
    expect(isMobileDevice({ chUaMobile: null, userAgent: IPAD_DESKTOP_UA })).toBe(false);
    expect(isMobileDevice({ chUaMobile: null, userAgent: IPAD_MOBILE_TOKEN })).toBe(false);
    // Приложение KEPwise на iPad (WKWebView): «Macintosh» вместе с «Mobile/15E148» — замер 11.11.
    expect(
      isMobileDevice({
        chUaMobile: null,
        userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KEPwiseApp",
      }),
    ).toBe(false);
    // А то же приложение на iPhone — телефон.
    expect(
      isMobileDevice({
        chUaMobile: null,
        userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KEPwiseApp",
      }),
    ).toBe(true);
    expect(isMobileDevice({ chUaMobile: null, userAgent: FIREFOX_ANDROID })).toBe(true);
    expect(isMobileDevice({ chUaMobile: null, userAgent: SAMSUNG_PHONE })).toBe(true);
    expect(isMobileDevice({ chUaMobile: null, userAgent: SAMSUNG_TABLET })).toBe(false);
    expect(isMobileDevice({ chUaMobile: null, userAgent: WINDOWS_CHROME })).toBe(false);
  });
  it("?1 авторитетен даже с UA iPad", () => {
    expect(isMobileDevice({ chUaMobile: "?1", userAgent: IPAD_MOBILE_TOKEN })).toBe(true);
  });
  it("нет данных — считаем ПК", () => {
    expect(isMobileDevice({ chUaMobile: null, userAgent: null })).toBe(false);
  });
});

describe("parentPath — «назад» на уровень выше в разделах с колонкой", () => {
  it("с карточки — в раздел, с подстраницы — на карточку, с корня — корень", () => {
    expect(parentPath("/employees/abc")).toBe("/employees");
    expect(parentPath("/employees/new")).toBe("/employees");
    expect(parentPath("/fleet/abc/damage")).toBe("/fleet/abc");
    expect(parentPath("/fleet/abc/damage/report")).toBe("/fleet/abc/damage");
    expect(parentPath("/fleet")).toBe("/fleet");
  });
});

describe("upwardPath — «назад», когда истории нет (ссылка из письма, push, QR)", () => {
  it("поднимается на уровень выше, раздел из хаба — в «Инструменты»", () => {
    expect(upwardPath("/inventory/counts/abc")).toBe("/inventory/counts");
    expect(upwardPath("/inventory/counts/abc/close")).toBe("/inventory/counts/abc");
    expect(upwardPath("/inventory/counts")).toBe("/inventory");
    expect(upwardPath("/incidents/accidents/abc")).toBe("/incidents/accidents");
    expect(upwardPath("/insurance/abc")).toBe("/insurance");
    expect(upwardPath("/inventory")).toBe("/tools");
    expect(upwardPath("/incidents")).toBe("/tools");
  });
  it("«Команда и права» и «Ответственные» — не корни: «назад» есть и ведёт в «Настройки»", () => {
    for (const p of ["/settings/team", "/settings/responsibilities"]) {
      expect(canGoBackFrom(p, true)).toBe(true);
      expect(upwardPath(p)).toBe("/settings");
    }
  });
  it("с корня раздела и из кабинета платформы подниматься некуда", () => {
    for (const root of ROOT_PATHS) expect(upwardPath(root)).toBeNull();
    expect(upwardPath("/tools")).toBeNull();
    expect(upwardPath("/platform")).toBeNull();
    expect(upwardPath("/")).toBeNull();
  });
  it("перешагивает адреса без своей страницы", () => {
    expect(upwardPath("/kepgeo/abc/history")).toBe("/kepgeo");
    expect(upwardPath("/marktzugang/lists/GLS")).toBe("/marktzugang");
    expect(upwardPath("/marktzugang/batches/abc")).toBe("/marktzugang");
  });
  // /cards только перенаправляет на «Аудит»: подъём на него увёл бы человека из «Карт» в
  // другую вкладку. Экраны под /cards поднимаются в реестр.
  it("загрузка и откат файлов топлива поднимаются в «Аудит» — их вкладку, а не в «Заправки»", () => {
    expect(upwardPath("/fuel/transactions/import")).toBe("/fuel/audit");
    expect(upwardPath("/fuel/transactions/statements")).toBe("/fuel/audit");
    // Карточка заправки остаётся в «Заправках».
    expect(upwardPath("/fuel/transactions/7f3c")).toBe("/fuel/transactions");
  });
  it("экраны «Карт» поднимаются в реестр, а не на перенаправление /cards", () => {
    expect(upwardPath("/cards/handovers")).toBe("/cards/registry");
    expect(upwardPath("/cards/handover")).toBe("/cards/registry");
    expect(upwardPath("/cards/registry/c1")).toBe("/cards/registry");
    expect(upwardPath("/cards/registry/c1/edit")).toBe("/cards/registry/c1");
    expect(upwardPath("/cards/registry")).toBeNull();
    expect(upwardPath("/cards")).toBeNull();
  });
  // Сторож: «назад» без истории не должен вести на 404. Карта страниц — та же,
  // что у QA (qa/map.json); новая вложенная страница без страницы-родителя
  // уронит этот тест — тогда родителя надо добавить в NO_PAGE.
  it("с любой страницы приложения ведёт на существующую страницу", () => {
    const map = JSON.parse(readFileSync(join(process.cwd(), "qa/map.json"), "utf8")) as { routes: { route: string }[] };
    const routes = new Set(map.routes.map((r) => r.route));
    const toPattern = (path: string) => path.replace(/\[[^\]]+\]/g, "[x]");
    const known = new Set([...routes].map(toPattern));
    const bad: string[] = [];
    for (const { route } of map.routes) {
      const up = upwardPath(route);
      if (up !== null && !known.has(toPattern(up))) bad.push(`${route} → ${up}`);
    }
    expect(bad).toEqual([]);
  });
});

describe("isPadDevice — планшет: раскладка ПК в любой ориентации", () => {
  it("iPad: по токену iPad или по «Macintosh» с мультитачем (Safari на iPadOS)", () => {
    expect(isPadDevice(IPAD_MOBILE_TOKEN, 5)).toBe(true);
    expect(isPadDevice(IPAD_DESKTOP_UA, 5)).toBe(true);
    // Настоящий Mac: тот же UA, но без касаний — не планшет.
    expect(isPadDevice(IPAD_DESKTOP_UA, 0)).toBe(false);
  });
  it("Android-планшет — да, телефоны и ПК — нет", () => {
    expect(isPadDevice(ANDROID_TABLET, 5)).toBe(true);
    expect(isPadDevice(SAMSUNG_TABLET, 5)).toBe(true);
    expect(isPadDevice(IPHONE, 5)).toBe(false);
    expect(isPadDevice(ANDROID_PHONE, 5)).toBe(false);
    expect(isPadDevice(SAMSUNG_PHONE, 5)).toBe(false);
    expect(isPadDevice(FIREFOX_ANDROID, 5)).toBe(false);
    expect(isPadDevice(WINDOWS_CHROME, 10)).toBe(false);
  });
  // Первый кадр глазами PAD_SCRIPT: устройство и ширина окна в момент загрузки.
  const firstFrame = (userAgent: string, maxTouchPoints: number, width: number, screenWidth = width) => {
    const attrs = new Set<string>();
    const doc = { documentElement: { setAttribute: (k: string) => void attrs.add(k) } };
    new Function("navigator", "document", "window", PAD_SCRIPT)({ userAgent, maxTouchPoints }, doc, { innerWidth: width, screen: { width: screenWidth } });
    return attrs.has(PAD_ATTR);
  };
  it("PAD_SCRIPT повторяет isPadDevice и ставит атрибут на <html>", () => {
    for (const [ua, touch] of [
      [IPAD_MOBILE_TOKEN, 5], [IPAD_DESKTOP_UA, 5], [IPAD_DESKTOP_UA, 0], [ANDROID_TABLET, 5],
      [IPHONE, 5], [ANDROID_PHONE, 5], [WINDOWS_CHROME, 0], [SAMSUNG_TABLET, 5], [FIREFOX_ANDROID, 5],
    ] as const) {
      expect(firstFrame(ua, touch, 834), ua).toBe(isPadDevice(ua, touch));
    }
  });
  // Окно планшета бывает узким: Split View, Slide Over, а с iPadOS 26 — любое окно, которое
  // человек сжал. Раскладка ПК с меню 256 в окне 375 px оставила бы странице сотню пикселей.
  it("узкое окно планшета — раскладка телефона; iPad mini на весь экран — всё ещё ПК", () => {
    expect(PAD_MIN_WIDTH).toBeLessThanOrEqual(744);
    // Меню 256 → странице не меньше 484 px: ниже владелец 26.10 счёл тесным.
    expect(PAD_MIN_WIDTH - 256).toBeGreaterThanOrEqual(484);
    for (const [width, pad] of [[1376, true], [834, true], [744, true], [PAD_MIN_WIDTH, true], [PAD_MIN_WIDTH - 1, false], [590, false], [375, false]] as const) {
      expect(padLayoutAt(width), String(width)).toBe(pad);
      expect(firstFrame(IPAD_DESKTOP_UA, 5, width), String(width)).toBe(pad);
    }
    // Телефон планшетом не становится при любой ширине.
    expect(firstFrame(IPHONE, 5, 1200)).toBe(false);
  });
  it("ширина окна ещё неизвестна (0 на старте WKWebView) — берём ширину экрана, а без неё считаем окно широким", () => {
    expect(padLayoutAt(0)).toBe(true);
    expect(firstFrame(IPAD_DESKTOP_UA, 5, 0, 1032)).toBe(true);
    expect(firstFrame(IPAD_DESKTOP_UA, 5, 0, 375)).toBe(false);
    expect(firstFrame(IPAD_DESKTOP_UA, 5, 0, 0)).toBe(true);
  });
  it("вариант lg в globals.css читает тот же атрибут", () => {
    const css = readFileSync(join(__dirname, "../../app/globals.css"), "utf8");
    // :where — иначе ветка планшета перебивала бы `xl:` (сломанный обзор на iPad 13", 26.10).
    expect(css).toContain(`:where(html[${PAD_ATTR}]) & { @slot; }`);
    // Меню 256 на всём, что уже 1536 (планшет в обеих ориентациях, ноутбук); широкий ПК — 336 (решение 26.10).
    expect(css).toMatch(/@media \(max-width: 1535\.98px\) \{\s*\.app-sidebar \{\s*width: 256px;/);
  });
});
