import { afterEach, describe, expect, it } from "vitest";
import { cleanup, render } from "@testing-library/react";
import { PAD_ATTR, PAD_MIN_WIDTH } from "@/lib/layout/desktop";
import { PadFlag } from "./pad-flag";

const IPAD = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15 KEPwiseApp";
const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KEPwiseApp";

function device(userAgent: string, maxTouchPoints: number, width: number) {
  Object.defineProperty(window.navigator, "userAgent", { value: userAgent, configurable: true });
  Object.defineProperty(window.navigator, "maxTouchPoints", { value: maxTouchPoints, configurable: true });
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
}
function resize(width: number) {
  Object.defineProperty(window, "innerWidth", { value: width, configurable: true, writable: true });
  window.dispatchEvent(new Event("resize"));
}
const pad = () => document.documentElement.hasAttribute(PAD_ATTR);

afterEach(() => {
  cleanup();
  document.documentElement.removeAttribute(PAD_ATTR);
});

describe("PadFlag — метка планшета, пока открыта оболочка", () => {
  it("ставит метку после входа без перезагрузки (скрипт из разметки тогда не выполняется)", () => {
    device(IPAD, 5, 834);
    expect(pad()).toBe(false);
    render(<PadFlag />);
    expect(pad()).toBe(true);
  });
  it("узкое окно — раскладка телефона, вернули ширину — снова ПК", () => {
    device(IPAD, 5, 1032);
    render(<PadFlag />);
    resize(375);
    expect(pad()).toBe(false);
    resize(PAD_MIN_WIDTH);
    expect(pad()).toBe(true);
  });
  it("вышли из оболочки — метки нет, и за окном больше не следим", () => {
    device(IPAD, 5, 1032);
    const { unmount } = render(<PadFlag />);
    unmount();
    expect(pad()).toBe(false);
    resize(1200);
    expect(pad()).toBe(false);
  });
  it("телефон планшетом не становится", () => {
    device(IPHONE, 5, 390);
    render(<PadFlag />);
    resize(1200);
    expect(pad()).toBe(false);
  });
});
