import { afterEach, describe, expect, it } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { renderToString } from "react-dom/server";
import { PhotoImg } from "./photo-img";

/** Что браузер знает о картинке в момент, когда страница ожила. */
function imageState(complete: boolean, naturalWidth: number) {
  Object.defineProperty(HTMLImageElement.prototype, "complete", { configurable: true, get: () => complete });
  Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => naturalWidth });
}

afterEach(() => {
  cleanup();
  delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).complete;
  delete (HTMLImageElement.prototype as unknown as Record<string, unknown>).naturalWidth;
});

describe("PhotoImg", () => {
  it("с сервера приходит видимой — фото из кэша встаёт с первым кадром, а не вплывает", () => {
    const html = renderToString(<PhotoImg src="/employees/e1/photo?v=1" alt="Ion" className="size-9 rounded-full" />);
    expect(html).not.toMatch(/opacity-0/);
  });
  it("уже загружена (кэш) — остаётся видимой, без мигания", () => {
    imageState(true, 400);
    render(<PhotoImg src="/employees/e1/photo?v=1" alt="Ion" className="size-9 rounded-full" />);
    expect(screen.getByAltText("Ion").className).toMatch(/opacity-100/);
  });
  it("ещё грузится — прозрачна, после onLoad видна", () => {
    imageState(false, 0);
    render(<PhotoImg src="/employees/e1/photo?v=1" alt="Ion" className="size-9 rounded-full" />);
    const img = screen.getByAltText("Ion");
    expect(img.className).toMatch(/opacity-0/);
    fireEvent.load(img);
    expect(img.className).toMatch(/opacity-100/);
    expect(img.getAttribute("src")).toBe("/employees/e1/photo?v=1");
  });
  it("ошибка загрузки — запасной вид вместо битой картинки", () => {
    imageState(false, 0);
    render(<PhotoImg src="/x" alt="Ion" className="size-9" brokenView={<span>II</span>} />);
    fireEvent.error(screen.getByAltText("Ion"));
    expect(screen.queryByAltText("Ion")).toBeNull();
    expect(screen.getByText("II")).toBeTruthy();
  });
  it("ошибка случилась до того, как страница ожила, — тоже запасной вид", () => {
    imageState(true, 0);
    render(<PhotoImg src="/x" alt="Ion" className="size-9" brokenView={<span>II</span>} />);
    expect(screen.queryByAltText("Ion")).toBeNull();
    expect(screen.getByText("II")).toBeTruthy();
  });
});
