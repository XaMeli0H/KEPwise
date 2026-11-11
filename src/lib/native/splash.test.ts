import { afterEach, describe, expect, it } from "vitest";
import { screenSettled } from "./splash";

function img(top: number, complete: boolean): HTMLImageElement {
  const el = document.createElement("img");
  Object.defineProperty(el, "complete", { value: complete });
  el.getBoundingClientRect = () => ({ width: 40, height: 40, top, bottom: top + 40, left: 0, right: 40, x: 0, y: top, toJSON: () => ({}) });
  document.body.appendChild(el);
  return el;
}

afterEach(() => {
  document.body.innerHTML = "";
});

describe("screenSettled — когда убирать заставку приложения", () => {
  it("пустой экран без скелетонов — готов", () => {
    expect(screenSettled(document, 800)).toBe(true);
  });
  it("пока виден скелетон — не готов", () => {
    document.body.innerHTML = '<div class="shimmer"></div>';
    expect(screenSettled(document, 800)).toBe(false);
  });
  it("лицо в видимой части ещё грузится — не готов; загрузилось — готов", () => {
    img(100, false);
    expect(screenSettled(document, 800)).toBe(false);
    document.body.innerHTML = "";
    img(100, true);
    expect(screenSettled(document, 800)).toBe(true);
  });
  it("картинку ниже экрана не ждём", () => {
    img(2000, false);
    expect(screenSettled(document, 800)).toBe(true);
  });
});
