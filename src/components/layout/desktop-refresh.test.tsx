// Обновление колонки на ПК без F5 (решение прогулки 03.10 № 5): при возврате на
// вкладку не чаще раза в минуту, раз в 10 минут по таймеру, на телефоне — никогда.
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
vi.mock("next/navigation", () => ({
  useRouter: () => ({ refresh, back: () => {}, push: () => {} }),
}));

const { DesktopRefresh, REFRESH_INTERVAL_MS, REFRESH_MIN_GAP_MS } = await import("./desktop-refresh");

let wide = true;
function setVisibility(state: "visible" | "hidden") {
  Object.defineProperty(document, "visibilityState", { configurable: true, get: () => state });
  document.dispatchEvent(new Event("visibilitychange"));
}

beforeEach(() => {
  vi.useFakeTimers();
  refresh.mockClear();
  window.matchMedia = ((q: string) => ({ matches: wide && q === "(min-width: 1280px)", media: q })) as unknown as typeof window.matchMedia;
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  wide = true;
});

describe("DesktopRefresh", () => {
  it("на ПК: возврат на вкладку обновляет не чаще раза в минуту", () => {
    render(<DesktopRefresh />);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).not.toHaveBeenCalled(); // только что открыли — рано
    vi.advanceTimersByTime(REFRESH_MIN_GAP_MS);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).toHaveBeenCalledTimes(1);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).toHaveBeenCalledTimes(1); // минута ещё не прошла
  });

  it("на ПК: раз в 10 минут, пока вкладка видна", () => {
    render(<DesktopRefresh />);
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it("на телефоне (окно уже 1280) ничего не делает", () => {
    wide = false;
    render(<DesktopRefresh />);
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS * 2);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).not.toHaveBeenCalled();
  });
});
