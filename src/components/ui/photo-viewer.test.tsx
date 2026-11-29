// Фото на весь экран (спек 2026-11-28 § 6.7): «назад» закрывает фото, а не страницу;
// двойное касание увеличивает; при увеличении палец двигает снимок, а не листает.
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { PhotoViewer } from "./photo-viewer";

const ru = messagesFor("ru");

function show(urls = ["/a.jpg"], onClose = vi.fn()) {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <PhotoViewer urls={urls} startIndex={0} onClose={onClose} />
    </I18nProvider>,
  );
  return { onClose };
}

/** Касание без сдвига; два подряд — двойное касание. */
function tap(el: Element, x: number, y: number) {
  fireEvent.touchStart(el, { touches: [{ clientX: x, clientY: y }] });
  fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: x, clientY: y }] });
}

/** jsdom без PointerEvent: React слушает по имени события, clientX берёт у MouseEvent. */
function pointer(el: Element, type: "pointerdown" | "pointerup", x: number) {
  act(() => {
    el.dispatchEvent(new MouseEvent(type, { bubbles: true, clientX: x }));
  });
}

function loadImage(w = 400, h = 400) {
  const img = document.querySelector("img") as HTMLImageElement;
  Object.defineProperty(img, "naturalWidth", { configurable: true, value: w });
  Object.defineProperty(img, "naturalHeight", { configurable: true, value: h });
  fireEvent.load(img);
  return img;
}

const pane = () => document.querySelector<HTMLElement>("[data-zoom-pane]") as HTMLElement;

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal(
    "ResizeObserver",
    class {
      constructor(private cb: ResizeObserverCallback) {}
      observe(el: Element) {
        this.cb([{ target: el } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  for (const key of ["clientWidth", "clientHeight"])
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
});

describe("PhotoViewer", () => {
  it("показ кладёт одну запись истории — pushState ровно с двумя аргументами (без адреса)", () => {
    const push = vi.spyOn(window.history, "pushState");
    show();
    expect(push).toHaveBeenCalledTimes(1);
    expect(push).toHaveBeenCalledWith({ kwPhoto: true }, "");
  });

  it("popstate («назад») зовёт onClose, адрес прежний", () => {
    const url = window.location.href;
    const { onClose } = show();
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.location.href).toBe(url);
  });

  it("✕ идёт через history.back(), а не зовёт onClose напрямую", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const { onClose } = show();
    fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("тап по чёрному полю вне снимка закрывает через history.back(), по снимку — нет", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    const img = loadImage();
    fireEvent.click(img);
    expect(back).not.toHaveBeenCalled();
    fireEvent.click(pane());
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("двойное касание — scale(2.5)", () => {
    show();
    const img = loadImage();
    tap(pane(), 200, 400);
    tap(pane(), 200, 400);
    expect((img.parentElement as HTMLElement).style.transform).toContain("scale(2.5)");
  });

  it("при масштабе 1 свайп листает, при увеличении — нет", () => {
    show(["/a.jpg", "/b.jpg"]);
    loadImage();
    const root = screen.getByRole("dialog");
    pointer(root, "pointerdown", 300);
    pointer(root, "pointerup", 100);
    expect(screen.getByText("2 / 2")).toBeTruthy();
    // назад на первый и увеличиваем
    pointer(root, "pointerdown", 100);
    pointer(root, "pointerup", 300);
    expect(screen.getByText("1 / 2")).toBeTruthy();
    loadImage();
    tap(pane(), 200, 400);
    tap(pane(), 200, 400);
    pointer(root, "pointerdown", 300);
    pointer(root, "pointerup", 100);
    expect(screen.getByText("1 / 2")).toBeTruthy();
  });

  it("закрыли кодом без popstate — своя запись снимается одним history.back()", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    cleanup();
    vi.advanceTimersByTime(0);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("щипок по окну не увеличивает страницу: жест Safari гасится", () => {
    show();
    const ev = new Event("gesturestart", { bubbles: true, cancelable: true });
    screen.getByRole("dialog").dispatchEvent(ev);
    expect(ev.defaultPrevented).toBe(true);
  });

  it("StrictMode: запись одна, фото не закрывается само, после ✕ и popstate state — страницы", () => {
    window.history.replaceState({ page: 1 }, "");
    const push = vi.spyOn(window.history, "pushState");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {
      window.history.replaceState({ page: 1 }, "");
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const onClose = vi.fn();
    render(
      <StrictMode>
        <I18nProvider locale="ru" messages={ru}>
          <PhotoViewer urls={["/a.jpg"]} startIndex={0} onClose={onClose} />
        </I18nProvider>
      </StrictMode>,
    );
    act(() => {
      vi.advanceTimersByTime(10);
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(back).not.toHaveBeenCalled();
    expect(screen.getByRole("dialog")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(window.history.state).toEqual({ page: 1 });
  });

  it("router.refresh() стёр метку, но ключ книги жив — ✕ всё равно идёт через back()", () => {
    window.history.replaceState({ __kw: "k0" }, "");
    const realPush = window.history.pushState.bind(window.history);
    vi.spyOn(window.history, "pushState").mockImplementation((st, t) =>
      realPush({ ...(st as object), __kw: "k1" }, t),
    );
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    const { onClose } = show();
    window.history.replaceState({ __NA: true, __kw: "k1" }, "");
    fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(onClose).not.toHaveBeenCalled();
  });

  it("второй ✕ до popstate не шлёт второй back()", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    const x = screen.getByRole("button", { name: ru.photoClose });
    fireEvent.click(x);
    fireEvent.click(x);
    fireEvent.keyDown(window, { key: "Escape" });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("двойной тап по чёрному полю не закрывает фото", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    loadImage();
    fireEvent.click(pane());
    fireEvent.click(pane());
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(back).not.toHaveBeenCalled();
  });

  it("при масштабе 1 снимок вписан с запасом 96 px по высоте", () => {
    show();
    const img = loadImage(400, 2000);
    expect(parseFloat((img.parentElement as HTMLElement).style.height)).toBeLessThanOrEqual(800 - 96);
  });
});
