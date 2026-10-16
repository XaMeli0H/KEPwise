import { render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const preloadMapkit = vi.fn(() => Promise.resolve());
vi.mock("@/lib/maps/mapkit-client", () => ({ preloadMapkit: () => preloadMapkit() }));

import { MapkitPreload } from "./mapkit-preload";

beforeEach(() => {
  vi.useFakeTimers();
  preloadMapkit.mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  Object.defineProperty(navigator, "connection", { value: undefined, configurable: true });
});

describe("MapkitPreload", () => {
  it("enabled=false: ни preconnect, ни вызова", () => {
    const { container } = render(<MapkitPreload enabled={false} />);
    vi.advanceTimersByTime(10_000);
    expect(container.querySelector("link")).toBeNull();
    expect(document.querySelector('link[rel="preconnect"]')).toBeNull();
    expect(preloadMapkit).not.toHaveBeenCalled();
  });

  it("saveData: вызова нет", () => {
    Object.defineProperty(navigator, "connection", { value: { saveData: true }, configurable: true });
    render(<MapkitPreload enabled />);
    vi.advanceTimersByTime(10_000);
    expect(preloadMapkit).not.toHaveBeenCalled();
  });

  it("enabled: preconnect к обоим хостам, вызов только после простоя", () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    render(<MapkitPreload enabled />);
    const hrefs = [...document.querySelectorAll('link[rel="preconnect"]')].map((l) => l.getAttribute("href"));
    expect(hrefs).toEqual(expect.arrayContaining(["https://cdn.apple-mapkit.com", "https://api.apple-mapkit.com"]));
    vi.advanceTimersByTime(1_900);
    expect(preloadMapkit).not.toHaveBeenCalled();
    vi.advanceTimersByTime(200);
    expect(preloadMapkit).toHaveBeenCalledTimes(1);
  });

  it("размонтирование до простоя отменяет вызов", () => {
    const { unmount } = render(<MapkitPreload enabled />);
    unmount();
    vi.advanceTimersByTime(10_000);
    expect(preloadMapkit).not.toHaveBeenCalled();
  });
});
