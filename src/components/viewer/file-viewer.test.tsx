// Экран просмотра (спек 2026-11-28 § 6.4): загрузка и ошибка — словами, фото и PDF,
// «Поделиться»/«Скачать» — по среде, «не вышло показать» — никогда не пустой экран,
// увеличение двойным касанием, закрытие ✕, Esc и свайпом от края на ярлыке iPhone.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import type { ViewerState } from "@/lib/viewer/store";

vi.mock("@/lib/download/client", () => ({
  shareFile: vi.fn(),
  saveFile: vi.fn(),
  canShareFile: vi.fn(),
  canSaveFile: vi.fn(),
}));
// renderWidth настоящий: pdf.ts тянет pdf.js только внутри openPdf
vi.mock("@/lib/viewer/pdf", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/viewer/pdf")>()),
  openPdf: vi.fn(),
}));

import { canSaveFile, canShareFile, saveFile, shareFile } from "@/lib/download/client";
import { openPdf, type PdfDoc } from "@/lib/viewer/pdf";
import { FileViewer } from "./file-viewer";

const ru = messagesFor("ru");
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

type Shown = Exclude<ViewerState, { kind: "closed" }>;

const photo = new File(["jpg"], "Führerschein – Max Mustermann.jpg", { type: "image/jpeg" });
const scan = new File(["%PDF-1.7"], "Versicherung – Max Mustermann.pdf", { type: "application/pdf" });
const openImage = (): Shown => ({ kind: "open", seq: 1, name: "Führerschein", file: photo, viewer: "image", page: null });
const openScan = (page: number | null = null): Shown => ({
  kind: "open",
  seq: 2,
  name: "Versicherung",
  file: scan,
  viewer: "pdf",
  page,
});

function show(state: Shown) {
  const onClose = vi.fn();
  const onRefresh = vi.fn();
  const r = render(
    <I18nProvider locale="ru" messages={ru}>
      <FileViewer state={state} onClose={onClose} onRefresh={onRefresh} />
    </I18nProvider>,
  );
  return { ...r, onClose, onRefresh };
}

function fakeDoc(pageCount = 3) {
  const doc = {
    pageCount,
    pageSize: vi.fn(async () => ({ width: 600, height: 800 })),
    renderPage: vi.fn<(n: number, pixelWidth: number) => Promise<Blob>>(
      async () => new Blob(["jpg"], { type: "image/jpeg" }),
    ),
    destroy: vi.fn(async () => {}),
  } satisfies PdfDoc;
  vi.mocked(openPdf).mockResolvedValue(doc);
  return doc;
}

/** Касание без сдвига; два подряд — двойное касание. */
function tap(el: Element, x: number, y: number) {
  fireEvent.touchStart(el, { touches: [{ clientX: x, clientY: y }] });
  fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: x, clientY: y }] });
}

function swipe(el: Element, fromX: number, toX: number) {
  fireEvent.touchStart(el, { touches: [{ clientX: fromX, clientY: 300 }] });
  fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: toX, clientY: 310 }] });
}

/** Собственный размер картинки — jsdom картинки не декодирует. */
function natural(width: number, height: number) {
  Object.defineProperty(HTMLImageElement.prototype, "naturalWidth", { configurable: true, get: () => width });
  Object.defineProperty(HTMLImageElement.prototype, "naturalHeight", { configurable: true, get: () => height });
}

const scrollIntoView = vi.fn();
let urlSeq = 0;

beforeEach(() => {
  vi.mocked(canShareFile).mockReturnValue(true);
  vi.mocked(canSaveFile).mockReturnValue(true);
  vi.mocked(shareFile).mockResolvedValue(undefined);
  Object.defineProperty(URL, "createObjectURL", {
    configurable: true,
    writable: true,
    value: vi.fn(() => `blob:http://localhost/${++urlSeq}`),
  });
  Object.defineProperty(URL, "revokeObjectURL", { configurable: true, writable: true, value: vi.fn() });
  Element.prototype.scrollIntoView = scrollIntoView;
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
      takeRecords() {
        return [];
      }
    },
  );
  // Как в браузере: первое измерение приходит сразу после observe
  vi.stubGlobal(
    "ResizeObserver",
    class {
      cb: ResizeObserverCallback;
      constructor(cb: ResizeObserverCallback) {
        this.cb = cb;
      }
      observe(el: Element) {
        this.cb([{ target: el } as unknown as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    },
  );
  // Окно просмотра 400×800 — у jsdom раскладки нет
  Object.defineProperty(HTMLElement.prototype, "clientWidth", { configurable: true, get: () => 400 });
  Object.defineProperty(HTMLElement.prototype, "clientHeight", { configurable: true, get: () => 800 });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
  vi.unstubAllGlobals();
  for (const key of ["clientWidth", "clientHeight"])
    delete (HTMLElement.prototype as unknown as Record<string, unknown>)[key];
  for (const key of ["naturalWidth", "naturalHeight"])
    delete (HTMLImageElement.prototype as unknown as Record<string, unknown>)[key];
});

describe("FileViewer — загрузка и ошибка", () => {
  it("загрузка — имя файла, «Открываю…», фокус на ✕, ✕ закрывает", () => {
    const { onClose } = show({ kind: "loading", seq: 1, name: "Führerschein" });
    expect(screen.getByRole("dialog", { name: "Führerschein" })).toHaveAttribute("aria-modal", "true");
    expect(screen.getByText("Führerschein")).toBeTruthy();
    expect(screen.getByText(ru.viewerLoading)).toBeTruthy();
    const close = screen.getByRole("button", { name: ru.photoClose });
    expect(document.activeElement).toBe(close);
    fireEvent.click(close);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("ссылка устарела — текст и «Обновить»", () => {
    const { onRefresh } = show({ kind: "error", seq: 1, name: "Police", key: "viewerLinkExpired", refresh: true });
    expect(screen.getByText(ru.viewerLinkExpired)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: ru.viewerRefresh }));
    expect(onRefresh).toHaveBeenCalledOnce();
  });

  it("нет права — текст без «Обновить»", () => {
    show({ kind: "error", seq: 1, name: "Police", key: "dlErrNoRight", refresh: false });
    expect(screen.getByText(ru.dlErrNoRight)).toBeTruthy();
    expect(screen.queryByRole("button", { name: ru.viewerRefresh })).toBeNull();
  });
});

describe("FileViewer — фото", () => {
  it("картинка по blob-адресу, в шапке имя самого файла; ✕ и Esc закрывают; адрес отзывается", () => {
    const { onClose, unmount } = show(openImage());
    const img = screen.getByRole("img", { name: photo.name });
    const src = img.getAttribute("src");
    expect(src).toMatch(/^blob:/);
    expect(screen.getByText(photo.name)).toBeTruthy();
    expect(screen.queryByText("Führerschein")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(2);
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(src);
  });

  it("картинка не читается — «Не получилось показать файл.» и кнопки", () => {
    show(openImage());
    fireEvent.error(screen.getByRole("img", { name: photo.name }));
    expect(screen.getByText(ru.viewerCantShow)).toBeTruthy();
    expect(screen.getByRole("button", { name: ru.viewerShare })).toBeTruthy();
    expect(screen.getByRole("button", { name: ru.viewerDownload })).toBeTruthy();
  });

  it("двойное касание — scale(2.5) и обратно", () => {
    natural(1000, 500);
    show(openImage());
    const img = screen.getByRole("img", { name: photo.name });
    fireEvent.load(img);
    const content = img.parentElement as HTMLElement;
    tap(img, 200, 400);
    tap(img, 200, 400);
    expect(content.style.transform).toMatch(/scale\(2\.5\)/);
    tap(img, 200, 400);
    tap(img, 200, 400);
    expect(content.style.transform).not.toMatch(/scale/);
  });
});

describe("FileViewer — «Поделиться» и «Скачать»", () => {
  it("пока shareFile идёт — aria-busy и не нажимается; отказ — текст в самом просмотре", async () => {
    let fail!: (e: unknown) => void;
    vi.mocked(shareFile).mockImplementation(
      () =>
        new Promise<void>((_, reject) => {
          fail = reject;
        }),
    );
    show(openImage());
    const share = screen.getByRole("button", { name: ru.viewerShare });
    fireEvent.click(share);
    expect(shareFile).toHaveBeenCalledWith(photo);
    expect(share).toHaveAttribute("aria-busy", "true");
    expect(share).toBeDisabled();
    fireEvent.click(share);
    expect(shareFile).toHaveBeenCalledTimes(1);
    await act(async () => fail(new Error("Share failed")));
    expect(screen.getByRole("alert")).toHaveTextContent(ru.dlErrBuild);
    expect(share).not.toBeDisabled();
    expect(share).not.toHaveAttribute("aria-busy", "true");
  });

  it("человек закрыл меню — ошибки нет", async () => {
    show(openImage());
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: ru.viewerShare }));
    });
    expect(shareFile).toHaveBeenCalledOnce();
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("«Поделиться» — только где умеет среда", () => {
    vi.mocked(canShareFile).mockReturnValue(false);
    show(openImage());
    expect(screen.queryByRole("button", { name: ru.viewerShare })).toBeNull();
  });

  it("«Скачать» — только при canSaveFile()", () => {
    vi.mocked(canSaveFile).mockReturnValue(false);
    const first = show(openImage());
    expect(screen.queryByRole("button", { name: ru.viewerDownload })).toBeNull();
    first.unmount();
    vi.mocked(canSaveFile).mockReturnValue(true);
    show(openImage());
    fireEvent.click(screen.getByRole("button", { name: ru.viewerDownload }));
    expect(saveFile).toHaveBeenCalledWith(photo);
  });
});

describe("FileViewer — PDF", () => {
  it("3 страницы — «Стр. 1 из 3», три места под страницы, первой рисуется первая", async () => {
    const doc = fakeDoc(3);
    const { unmount } = show(openScan());
    expect(await screen.findByText("Стр. 1 из 3")).toBeTruthy();
    expect(document.querySelectorAll("[data-page]")).toHaveLength(3);
    await waitFor(() =>
      expect(document.querySelector('[data-page="1"] img')?.getAttribute("src")).toMatch(/^blob:/),
    );
    expect(doc.renderPage.mock.calls[0][0]).toBe(1);
    expect(scrollIntoView).not.toHaveBeenCalled();
    const src = document.querySelector('[data-page="1"] img')?.getAttribute("src");
    unmount();
    expect(URL.revokeObjectURL).toHaveBeenCalledWith(src);
    expect(doc.destroy).toHaveBeenCalled();
  });

  it("страница из адреса — прокрутка к ней", async () => {
    fakeDoc(3);
    show(openScan(2));
    expect(await screen.findByText("Стр. 2 из 3")).toBeTruthy();
    expect(scrollIntoView).toHaveBeenCalledOnce();
    expect(scrollIntoView.mock.contexts[0]).toBe(document.querySelector('[data-page="2"]'));
  });

  it("страница больше числа страниц — последняя", async () => {
    fakeDoc(3);
    show(openScan(99));
    expect(await screen.findByText("Стр. 3 из 3")).toBeTruthy();
    expect(scrollIntoView.mock.contexts.at(-1)).toBe(document.querySelector('[data-page="3"]'));
  });

  it("openPdf отказал — «Не получилось показать файл.» и кнопки по среде, не пустой экран", async () => {
    vi.mocked(openPdf).mockRejectedValue(new Error("pdf-load-timeout"));
    vi.mocked(canSaveFile).mockReturnValue(false);
    show(openScan());
    expect(await screen.findByText(ru.viewerCantShow)).toBeTruthy();
    expect(screen.getByRole("button", { name: ru.viewerShare })).toBeTruthy();
    expect(screen.queryByRole("button", { name: ru.viewerDownload })).toBeNull();
  });

  it("закрыли, пока PDF открывался, — документ уничтожается, как только откроется", async () => {
    const doc = fakeDoc(1);
    let resolve!: (d: PdfDoc) => void;
    vi.mocked(openPdf).mockImplementation(
      () =>
        new Promise<PdfDoc>((r) => {
          resolve = r;
        }),
    );
    const { unmount } = show(openScan());
    await waitFor(() => expect(openPdf).toHaveBeenCalledOnce());
    unmount();
    await act(async () => resolve(doc));
    expect(doc.destroy).toHaveBeenCalledOnce();
    expect(doc.renderPage).not.toHaveBeenCalled();
  });

  it("увеличение забирает прокрутку в модель, возврат к 1 отдаёт её обратно", async () => {
    fakeDoc(3);
    show(openScan());
    await screen.findByText("Стр. 1 из 3");
    const pane = document.querySelector<HTMLElement>("[data-zoom-pane]") as HTMLElement;
    let top = 300;
    Object.defineProperty(pane, "scrollTop", {
      configurable: true,
      get: () => top,
      set: (v: number) => {
        top = v;
      },
    });
    const content = pane.firstElementChild as HTMLElement;
    tap(pane, 200, 400);
    tap(pane, 200, 400);
    expect(top).toBe(0);
    expect(content.style.transform).toBe("translate(-300px, -1350px) scale(2.5)");
    expect(pane.style.overflow).toBe("hidden");
    tap(pane, 200, 400);
    tap(pane, 200, 400);
    expect(content.style.transform).toBe("");
    expect(pane.style.overflow).toBe("");
    expect(top).toBe(300);
  });
});

describe("FileViewer — страница под просмотром", () => {
  it("пока открыт — у оболочки inert и прокрутка body заперта, после закрытия — нет", () => {
    const shell = document.createElement("div");
    shell.className = "app-root";
    document.body.appendChild(shell);
    const { unmount } = show({ kind: "loading", seq: 1, name: "x" });
    expect(shell.hasAttribute("inert")).toBe(true);
    expect(document.body.style.overflow).toBe("hidden");
    unmount();
    expect(shell.hasAttribute("inert")).toBe(false);
    expect(document.body.style.overflow).toBe("");
    shell.remove();
  });

  it("ярлык iPhone «Домой»: свайп от левого края закрывает", () => {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
    const { onClose } = show({ kind: "loading", seq: 1, name: "x" });
    const dialog = screen.getByRole("dialog");
    swipe(dialog, 30, 200); // начат не у края
    swipe(dialog, 10, 60); // короткий
    expect(onClose).not.toHaveBeenCalled();
    swipe(dialog, 10, 120);
    expect(onClose).toHaveBeenCalledOnce();
  });

  it("в приложении свайп «назад» делает WebKit — сам просмотр не закрывается", () => {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const { onClose } = show({ kind: "loading", seq: 1, name: "x" });
    swipe(screen.getByRole("dialog"), 10, 120);
    expect(onClose).not.toHaveBeenCalled();
  });
});
