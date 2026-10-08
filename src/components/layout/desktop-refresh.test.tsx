// Обновление раздела без F5 (решение прогулки 03.10 № 5): при возврате на
// вкладку не чаще раза в минуту — на любой ширине (/qa 08.10, U2), раз в 10 минут
// по таймеру — только на ПК.
import { cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const refresh = vi.fn();
// Один и тот же объект, как у Next: эффект таймера зависит только от router.
const router = { refresh, back: () => {}, push: () => {} };
let pathname = "/employees/a";
vi.mock("next/navigation", () => ({
  useRouter: () => router,
  usePathname: () => pathname,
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
  pathname = "/employees/a";
  document.body.innerHTML = "";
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

  it("на телефоне (окно уже 1280) таймера нет", () => {
    wide = false;
    render(<DesktopRefresh />);
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS * 2);
    expect(refresh).not.toHaveBeenCalled();
  });

  it("на телефоне возврат на вкладку обновляет — та же минута и та же метка «правит» (/qa 08.10, U2)", () => {
    wide = false;
    document.body.innerHTML = '<div class="split-pane"><form><input name="n"></form></div>';
    render(<DesktopRefresh />);
    vi.advanceTimersByTime(REFRESH_MIN_GAP_MS);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).toHaveBeenCalledTimes(1);
    // Правят форму карточки — набранное не теряем.
    document.querySelector(".split-pane input")!.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(REFRESH_MIN_GAP_MS);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("переход по адресу не перезапускает 10-минутный таймер", () => {
    const { rerender } = render(<DesktopRefresh />);
    vi.advanceTimersByTime(9 * 60_000);
    pathname = "/employees/b";
    rerender(<DesktopRefresh />);
    vi.advanceTimersByTime(60_000);
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("переход по адресу не сбрасывает момент последнего обновления", () => {
    const { rerender } = render(<DesktopRefresh />);
    vi.advanceTimersByTime(REFRESH_MIN_GAP_MS);
    pathname = "/employees/b";
    rerender(<DesktopRefresh />);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).toHaveBeenCalledTimes(1); // минута с открытия прошла — переход её не обнулил
  });

  it("смена адреса снимает метку «правит», оставленную без submit", () => {
    document.body.innerHTML = '<div class="split-pane"><form><input name="n"></form></div>';
    const { rerender } = render(<DesktopRefresh />);
    document.querySelector(".split-pane input")!.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    expect(refresh).not.toHaveBeenCalled();
    pathname = "/employees/b";
    rerender(<DesktopRefresh />);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it("пока правят форму в панели карточки — ни возврат на вкладку, ни таймер не обновляют (U-2)", () => {
    document.body.innerHTML = '<div class="split-pane"><form><input name="n"></form></div><form><input name="out"></form>';
    const { rerender } = render(<DesktopRefresh />);
    const inside = document.querySelector('.split-pane input')!;
    inside.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    setVisibility("hidden");
    setVisibility("visible");
    expect(refresh).not.toHaveBeenCalled();
    // Отправка формы снимает метку: следующий таймер обновляет.
    document.querySelector(".split-pane form")!.dispatchEvent(new Event("submit", { bubbles: true }));
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    // Правка снова, затем смена адреса — метка сброшена.
    inside.dispatchEvent(new Event("change", { bubbles: true }));
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(1);
    pathname = "/employees/b";
    rerender(<DesktopRefresh />);
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(2);
    // Форма вне панели (поиск колонки) обновлению не мешает.
    document.querySelector('input[name="out"]')!.dispatchEvent(new Event("input", { bubbles: true }));
    vi.advanceTimersByTime(REFRESH_INTERVAL_MS);
    expect(refresh).toHaveBeenCalledTimes(3);
  });
});
