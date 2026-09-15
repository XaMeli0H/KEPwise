import { describe, it, expect } from "vitest";
import { startsNavigation, navSampleIsUsable, pathOfHref, PENDING_NAV_MS } from "@/lib/activity/nav-timing";

const plain = { button: 0, metaKey: false, ctrlKey: false, shiftKey: false, altKey: false };
const link = (href: string, extra: Partial<{ target: string | null; download: boolean }> = {}) => ({
  href,
  target: extra.target ?? null,
  download: extra.download ?? false,
});

describe("startsNavigation", () => {
  it("обычный клик по внутренней ссылке на другой путь — засекаем", () => {
    expect(startsNavigation(link("/fleet"), plain, "/employees")).toBe(true);
  });

  it("ссылка на текущий путь — засечки нет: путь не сменится, и она достанется чужому переходу", () => {
    expect(startsNavigation(link("/fleet"), plain, "/fleet")).toBe(false);
    expect(startsNavigation(link("/fleet?filter=all"), plain, "/fleet")).toBe(false);
  });

  it("Cmd, Ctrl, Shift и средняя кнопка открывают рядом, а не здесь", () => {
    expect(startsNavigation(link("/fleet"), { ...plain, metaKey: true }, "/")).toBe(false);
    expect(startsNavigation(link("/fleet"), { ...plain, ctrlKey: true }, "/")).toBe(false);
    expect(startsNavigation(link("/fleet"), { ...plain, shiftKey: true }, "/")).toBe(false);
    expect(startsNavigation(link("/fleet"), { ...plain, button: 1 }, "/")).toBe(false);
  });

  it("target и download уводят мимо роутера", () => {
    expect(startsNavigation(link("/fleet", { target: "_blank" }), plain, "/")).toBe(false);
    expect(startsNavigation(link("/export.xlsx", { download: true }), plain, "/")).toBe(false);
    expect(startsNavigation(link("/fleet", { target: "_self" }), plain, "/")).toBe(true);
  });

  it("внешняя ссылка и клик мимо ссылки — не наш переход", () => {
    expect(startsNavigation(link("https://kepwise.de"), plain, "/")).toBe(false);
    expect(startsNavigation(null, plain, "/")).toBe(false);
  });
});

describe("navSampleIsUsable", () => {
  it("вкладка видима и переход уложился — замер годится", () => {
    expect(navSampleIsUsable(240, true)).toBe(true);
  });

  it("вкладка была не видна — замер мерил не приложение", () => {
    expect(navSampleIsUsable(240, false)).toBe(false);
  });

  it("переход дольше окна ожидания не записывается: 15 538 мс — это человек, а не страница", () => {
    expect(navSampleIsUsable(15_538, true)).toBe(false);
    expect(navSampleIsUsable(PENDING_NAV_MS - 1, true)).toBe(true);
  });
});

describe("pathOfHref", () => {
  it("отрезает строку запроса и якорь", () => {
    expect(pathOfHref("/fleet?status=at_base#top")).toBe("/fleet");
  });
});
