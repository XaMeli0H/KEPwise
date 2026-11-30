// Фото на весь экран (спек 2026-11-28 § 6.7): «назад» закрывает фото, а не страницу;
// двойное касание увеличивает; при увеличении палец двигает снимок, а не листает.
import { StrictMode } from "react";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { installHistoryLedger, uninstallHistoryLedger } from "@/components/layout/history-ledger";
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

  it("свайп и стрелка на краю не прячут снимок: размер не сбрасывается (одно фото)", () => {
    show(["/a.jpg"]);
    const img = loadImage();
    const root = screen.getByRole("dialog");
    pointer(root, "pointerdown", 300);
    pointer(root, "pointerup", 100);
    fireEvent.keyDown(window, { key: "ArrowRight" });
    fireEvent.keyDown(window, { key: "ArrowLeft" });
    expect(img.closest(".invisible")).toBeNull();
  });

  it("StrictMode: запись одна, фото не закрывается само, после ✕ и popstate state — страницы", () => {
    window.history.replaceState({ page: 1 }, "");
    const push = vi.spyOn(window.history, "pushState");
    const depth = { n: 0 };
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {
      depth.n -= 1;
      window.dispatchEvent(new PopStateEvent("popstate"));
    });
    const realPush = History.prototype.pushState.bind(window.history);
    push.mockImplementation((st, t) => {
      depth.n += 1;
      realPush(st, t);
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
    // Одна запись положена, одна снята: ни лишней, ни двойного «назад»
    expect(back).toHaveBeenCalledTimes(1);
    expect(depth.n).toBe(0);
  });

  it("router.refresh() стёр метку, но ключ книги жив — ✕ всё равно идёт через back()", () => {
    installHistoryLedger();
    try {
      const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
      const { onClose } = show();
      // Как HistoryUpdater Next: запись переписана без чужих меток
      window.history.replaceState({ __NA: true }, "");
      expect(window.history.state.kwPhoto).toBeUndefined();
      fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
      expect(back).toHaveBeenCalledTimes(1);
      expect(onClose).not.toHaveBeenCalled();
    } finally {
      cleanup();
      uninstallHistoryLedger();
    }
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

  it("настоящий двойной тап по чёрному полю: зум есть, закрытия нет", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    const img = loadImage();
    tap(pane(), 200, 100);
    fireEvent.click(pane());
    tap(pane(), 200, 100);
    fireEvent.click(pane());
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect((img.parentElement as HTMLElement).style.transform).toContain("scale(2.5)");
    expect(back).not.toHaveBeenCalled();
  });

  it("двойной тап для возврата масштаба, второй тап по чёрному, — не закрывает", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    loadImage();
    tap(pane(), 200, 400);
    tap(pane(), 200, 400);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    tap(pane(), 200, 100);
    fireEvent.click(pane());
    tap(pane(), 200, 100);
    fireEvent.click(pane());
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(back).not.toHaveBeenCalled();
  });

  it("одиночный тап по чёрному закрывает после окна — один back()", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    loadImage();
    tap(pane(), 200, 100);
    fireEvent.click(pane());
    act(() => {
      vi.advanceTimersByTime(400);
    });
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("снимок скрыт, пока не известен его размер: без кадра «на весь экран» до подгонки", () => {
    show();
    expect(pane().closest(".invisible")).not.toBeNull();
    loadImage();
    expect(pane().closest(".invisible")).toBeNull();
  });

  it("снимок не загрузился — «Не получилось показать файл.», а не чёрное поле; ✕ и листание работают (QA E4)", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show(["/dead.jpg", "/b.jpg"]);
    fireEvent.error(document.querySelector("img") as HTMLImageElement);
    expect(screen.getByText(ru.viewerCantShow)).toBeInTheDocument();
    expect(document.querySelector("img")).toBeNull();
    // Следующий снимок — снова картинка
    fireEvent.click(screen.getByRole("button", { name: ru.photoNext }));
    expect(screen.queryByText(ru.viewerCantShow)).toBeNull();
    expect(document.querySelector("img")?.getAttribute("src")).toBe("/b.jpg");
    fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("пустой список — ничего: ни записи в истории, ни запертой прокрутки (QA L2)", () => {
    const push = vi.spyOn(window.history, "pushState");
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    document.body.style.overflow = "";
    show([]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(push).not.toHaveBeenCalled();
    expect(document.body.style.overflow).toBe("");
    cleanup();
    vi.advanceTimersByTime(10);
    expect(back).not.toHaveBeenCalled();
  });

  it("страница увеличена щипком — жест по окну не гасится: страницу можно вернуть к 1 (QA U2)", () => {
    Object.defineProperty(window, "visualViewport", { configurable: true, value: { scale: 2, offsetLeft: 0 } });
    try {
      show();
      const ev = new Event("gesturestart", { bubbles: true, cancelable: true });
      screen.getByRole("dialog").dispatchEvent(ev);
      expect(ev.defaultPrevented).toBe(false);
    } finally {
      delete (window as unknown as Record<string, unknown>).visualViewport;
    }
  });

  it("✕ поставил back(), родитель размонтировал до popstate — второго back() нет", () => {
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
    show();
    fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
    cleanup();
    vi.advanceTimersByTime(10);
    expect(back).toHaveBeenCalledTimes(1);
  });
});
