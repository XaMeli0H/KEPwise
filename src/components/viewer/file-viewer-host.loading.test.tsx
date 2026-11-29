// Кадр на месте просмотра, пока его код ещё в пути или не загрузился (спек 2026-11-28 § 6.4,
// анти-цели § 2): сразу имя файла, ✕ и «Открываю…»; не загрузился — «Не получилось показать
// файл.», а не пустой экран. На ярлыке iPhone системного «назад» нет: ✕ и Esc — тот же путь, что
// у просмотра (шаг назад, popstate закрывает, запрос отменён); страница под кадром — inert, щипок
// по кадру её не увеличивает.
//
// Каждый тест сам решает, что с куском просмотра (динамический импорт ./file-viewer): подвешен
// или падает один раз. Модули свежие на каждый тест (vi.resetModules + vi.doMock: так заменяется
// и кусок, уже пришедший в прошлом тесте) — от порядка тестов ничего не зависит.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";

const nav = vi.hoisted(() => ({ refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/employees/a",
  useRouter: () => ({ refresh: nav.refresh }),
}));

const ru = messagesFor("ru");

/** «Поделиться» и «Скачать» кадра — под наблюдением; среда умеет обе. */
const dl = vi.hoisted(() => ({
  shareFile: vi.fn<(file: File, wanted?: () => boolean) => Promise<void>>(async () => {}),
  saveFile: vi.fn<(file: File) => void>(),
  canShareFile: vi.fn(() => true),
  canSaveFile: vi.fn(() => true),
}));

/** Свежие хост, состояние и словарь и свой кусок просмотра: подвешен (до `release`) или падает
 *  при первой загрузке. */
async function mount(chunk: "pending" | "fail-once") {
  const load = { calls: 0, released: false, wake: () => {} };
  vi.resetModules();
  vi.doMock("@/lib/download/client", () => dl);
  vi.doMock("./file-viewer", async () => {
    load.calls++;
    if (chunk === "fail-once" && load.calls === 1) throw new Error("кусок просмотра не загрузился");
    if (chunk === "pending" && !load.released) {
      await new Promise<void>((resolve) => {
        load.wake = resolve;
      });
    }
    return {
      FileViewer: ({ state }: { state: { kind: string } }) => <div data-testid="viewer" data-kind={state.kind} />,
    };
  });
  const [{ FileViewerHost }, store, { I18nProvider }] = await Promise.all([
    import("./file-viewer-host"),
    import("@/lib/viewer/store"),
    import("@/lib/i18n/context"),
  ]);
  render(
    <I18nProvider locale="ru" messages={ru}>
      <div className="app-root">
        <button>страница</button>
      </div>
      <FileViewerHost />
    </I18nProvider>,
  );
  const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
  /** Нажатие «открыть»: просмотр в «загрузке». */
  const open = (name: string) => {
    let view = null as ReturnType<typeof store.beginViewer>;
    act(() => {
      view = store.beginViewer(name);
    });
    if (!view) throw new Error("хоста нет");
    return view;
  };
  /** popstate того шага назад, что сделал ✕ или Esc. */
  const pop = () =>
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
  /** Отпустить подвешенный кусок — и до того, как его загрузка началась, и после. */
  const release = () => {
    load.released = true;
    load.wake();
  };
  return { store, back, open, pop, release, loads: () => load.calls, shell: document.querySelector(".app-root")! };
}

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  nav.refresh.mockReset();
  dl.shareFile.mockClear();
  dl.saveFile.mockClear();
  dl.canShareFile.mockReturnValue(true);
  dl.canSaveFile.mockReturnValue(true);
  delete (window as unknown as Record<string, unknown>).visualViewport;
});

const pdf = new File(["%PDF-1.7"], "Führerschein – Max Mustermann.pdf", { type: "application/pdf" });
const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";

function swipe(el: Element, fromX: number, toX: number) {
  fireEvent.touchStart(el, { touches: [{ clientX: fromX, clientY: 300 }] });
  fireEvent.touchEnd(el, { touches: [], changedTouches: [{ clientX: toX, clientY: 310 }] });
}

describe("FileViewerHost: кадр, пока код просмотра грузится", () => {
  it("сразу имя файла, «Открываю…» и ✕; ✕ — шаг назад, popstate закрывает, запрос отменён", async () => {
    const { store, back, open, pop } = await mount("pending");
    const view = open("Führerschein – Max Mustermann");
    const frame = screen.getByRole("dialog", { name: "Führerschein – Max Mustermann" });
    expect(frame).toHaveAttribute("aria-modal", "true");
    expect(frame).toHaveAttribute("data-kw-loading", "part");
    expect(screen.getByRole("heading", { name: "Führerschein – Max Mustermann" })).toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("Открываю…");
    expect(screen.queryByTestId("viewer")).toBeNull();

    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(back).toHaveBeenCalledTimes(1);
    // Закрывает popstate этого шага, а не нажатие
    expect(store.getViewerState()).toMatchObject({ kind: "loading" });
    pop();
    expect(store.getViewerState()).toEqual({ kind: "closed" });
    expect(view.signal.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("Esc — тот же путь, что ✕: шаг назад, popstate закрывает", async () => {
    const { store, back, open, pop } = await mount("pending");
    const view = open("a.pdf");
    fireEvent.keyDown(window, { key: "Escape" });
    expect(back).toHaveBeenCalledTimes(1);
    expect(store.getViewerState()).toMatchObject({ kind: "loading" });
    pop();
    expect(store.getViewerState()).toEqual({ kind: "closed" });
    expect(view.signal.aborted).toBe(true);
  });

  it("страница под кадром недоступна (inert), после — снова доступна; чужой inert остаётся", async () => {
    const { open, pop, shell } = await mount("pending");
    expect(shell).not.toHaveAttribute("inert");
    open("a.pdf");
    expect(shell).toHaveAttribute("inert");
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    pop();
    expect(shell).not.toHaveAttribute("inert");
    // Страницу уже закрыло другое окно (ModalInert) — кадр уходит, её метку не снимает
    shell.setAttribute("inert", "");
    open("b.pdf");
    fireEvent.keyDown(window, { key: "Escape" });
    pop();
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(shell).toHaveAttribute("inert");
  });

  it("щипок по кадру не увеличивает страницу: gesturestart и gesturechange отменены", async () => {
    const { open } = await mount("pending");
    open("a.pdf");
    const frame = screen.getByRole("dialog", { name: "a.pdf" });
    const start = new Event("gesturestart", { bubbles: true, cancelable: true });
    const change = new Event("gesturechange", { bubbles: true, cancelable: true });
    frame.dispatchEvent(start);
    frame.dispatchEvent(change);
    expect(start.defaultPrevented).toBe(true);
    expect(change.defaultPrevented).toBe(true);
  });

  it("страница увеличена щипком — жест по кадру не гасится: страницу можно вернуть к 1 (QA U2)", async () => {
    const { open } = await mount("pending");
    open("a.pdf");
    Object.defineProperty(window, "visualViewport", { configurable: true, value: { scale: 2, offsetLeft: 0 } });
    const start = new Event("gesturestart", { bubbles: true, cancelable: true });
    screen.getByRole("dialog", { name: "a.pdf" }).dispatchEvent(start);
    expect(start.defaultPrevented).toBe(false);
  });

  it("запрос отказал, пока код ещё в пути, — причина словами, а не «Открываю…» (QA E5)", async () => {
    const { store, open } = await mount("pending");
    const view = open("a.pdf");
    act(() => {
      store.showError(view.seq, "rptErrNetwork");
    });
    expect(screen.getByRole("alert")).toHaveTextContent(ru.rptErrNetwork);
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.queryByRole("button", { name: ru.viewerRefresh })).toBeNull();
  });

  it("код пришёл — кадр сменяется просмотром, запись истории та же", async () => {
    const { open, release } = await mount("pending");
    const push = vi.spyOn(window.history, "pushState");
    open("a.pdf");
    expect(screen.getByRole("dialog", { name: "a.pdf" })).toBeInTheDocument();
    release();
    expect(await screen.findByTestId("viewer")).toHaveAttribute("data-kind", "loading");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
  });
});

describe("FileViewerHost: кусок просмотра не загрузился (QA E5)", () => {
  /** Кусок упал: кадр на месте просмотра — уже не «пока грузится». */
  async function failed() {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const m = await mount("fail-once");
    const view = m.open("a.pdf");
    await waitFor(() => expect(m.loads()).toBe(1));
    // Не ожидание: сторож зависаний не должен его «лечить»
    await waitFor(() => expect(screen.getByRole("dialog", { name: "a.pdf" })).not.toHaveAttribute("data-kw-loading"));
    return { ...m, view };
  }

  it("файл ещё в пути — «Открываю…» и ✕ через «назад», а не пустой экран; следующее открытие показывает просмотр", async () => {
    const { store, back, open, pop, loads, view } = await failed();
    expect(screen.getByRole("status")).toHaveTextContent("Открываю…");
    expect(store.getViewerState()).toMatchObject({ kind: "loading" });

    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(back).toHaveBeenCalledTimes(1);
    pop();
    expect(store.getViewerState()).toEqual({ kind: "closed" });
    expect(view.signal.aborted).toBe(true);

    // Следующее открытие грузит кусок заново — теперь он приходит
    open("b.pdf");
    expect(await screen.findByTestId("viewer")).toHaveAttribute("data-kind", "loading");
    expect(loads()).toBe(2);
  });

  it("файл пришёл — «Не получилось показать файл.» и прежний путь кнопками «Поделиться»/«Скачать»", async () => {
    const { store, view } = await failed();
    act(() => {
      store.showFile(view.seq, pdf, "pdf", null);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(ru.viewerCantShow);
    // Пришедший файл называет себя сам
    expect(screen.getByRole("dialog", { name: pdf.name })).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: ru.viewerShare }));
    });
    expect(dl.shareFile).toHaveBeenCalledWith(pdf, expect.any(Function));
    const wanted = dl.shareFile.mock.calls[0][1] as () => boolean;
    expect(wanted()).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: ru.viewerDownload }));
    expect(dl.saveFile).toHaveBeenCalledWith(pdf);
  });

  it("«Поделиться» не вышло — причина в кадре; «Поделиться» и «Скачать» — только где работают", async () => {
    dl.shareFile.mockRejectedValueOnce(new Error("Share failed"));
    const { store, view } = await failed();
    act(() => {
      store.showFile(view.seq, pdf, null, null);
    });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: ru.viewerShare }));
    });
    expect(screen.getAllByRole("alert").map((a) => a.textContent)).toContain(ru.dlErrBuild);

    cleanup();
    dl.canShareFile.mockReturnValue(false);
    dl.canSaveFile.mockReturnValue(false);
    const again = await failed();
    act(() => {
      again.store.showFile(again.view.seq, pdf, "pdf", null);
    });
    expect(screen.queryByRole("button", { name: ru.viewerShare })).toBeNull();
    expect(screen.queryByRole("button", { name: ru.viewerDownload })).toBeNull();
  });

  it("ссылка протухла — «Ссылка на файл устарела» и «Обновить»: шаг назад, затем обновление страницы", async () => {
    const { store, back, pop, view } = await failed();
    act(() => {
      store.showError(view.seq, "viewerLinkExpired", true);
    });
    expect(screen.getByRole("alert")).toHaveTextContent(ru.viewerLinkExpired);
    fireEvent.click(screen.getByRole("button", { name: ru.viewerRefresh }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(nav.refresh).not.toHaveBeenCalled();
    pop();
    expect(store.getViewerState()).toEqual({ kind: "closed" });
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
  });

  it("сеть оборвалась — свои слова, без «Обновить»", async () => {
    const { store, view } = await failed();
    act(() => {
      store.showError(view.seq, "rptErrNetwork");
    });
    expect(screen.getByRole("alert")).toHaveTextContent(ru.rptErrNetwork);
    expect(screen.queryByRole("button", { name: ru.viewerRefresh })).toBeNull();
  });

  it("«Поделиться» в кадре: пока файл пишется — «готовлю» (крутилка, второй раз не нажимается); отказ уходит сам, как в просмотре", async () => {
    const { store, view } = await failed();
    act(() => {
      store.showFile(view.seq, pdf, "pdf", null);
    });
    let fail!: (e: unknown) => void;
    dl.shareFile.mockImplementationOnce(() => new Promise<void>((_, reject) => (fail = reject)));
    const share = screen.getByRole("button", { name: ru.viewerShare });
    fireEvent.click(share);
    expect(share).toHaveAttribute("aria-busy", "true");
    expect(share).toBeDisabled();
    expect(share.querySelector(".animate-spin")).not.toBeNull();
    fireEvent.click(share);
    expect(dl.shareFile).toHaveBeenCalledTimes(1);

    vi.useFakeTimers();
    try {
      await act(async () => fail(new Error("Share failed")));
      expect(share.querySelector(".animate-spin")).toBeNull();
      expect(share).not.toBeDisabled();
      const texts = () => screen.getAllByRole("alert").map((a) => a.textContent);
      expect(texts()).toContain(ru.dlErrBuild);
      act(() => {
        vi.advanceTimersByTime(5999);
      });
      expect(texts()).toContain(ru.dlErrBuild);
      act(() => {
        vi.advanceTimersByTime(1);
      });
      expect(texts()).not.toContain(ru.dlErrBuild);
      // «Не получилось показать файл.» остаётся
      expect(texts()).toContain(ru.viewerCantShow);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("FileViewerHost: свайп «назад» от края у кадра (ярлык iPhone «Домой»)", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("от левого края вправо — закрывает тем же путём, что ✕; не от края и короткий — нет", async () => {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
    const { store, back, open, pop } = await mount("pending");
    const view = open("a.pdf");
    const frame = screen.getByRole("dialog", { name: "a.pdf" });
    swipe(frame, 30, 200); // начат не у края
    swipe(frame, 10, 60); // короткий
    expect(back).not.toHaveBeenCalled();
    swipe(frame, 10, 120);
    expect(back).toHaveBeenCalledTimes(1);
    pop();
    expect(store.getViewerState()).toEqual({ kind: "closed" });
    expect(view.signal.aborted).toBe(true);
  });

  it("страница увеличена щипком — край и путь пальца по экрану, а не по раскладке (QA U2)", async () => {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
    const { back, open } = await mount("pending");
    open("a.pdf");
    // 2×, страница сдвинута: край экрана — x 100 раскладки
    Object.defineProperty(window, "visualViewport", { configurable: true, value: { scale: 2, offsetLeft: 100 } });
    const frame = screen.getByRole("dialog", { name: "a.pdf" });
    swipe(frame, 140, 240); // 80 px экрана от края — не «назад»
    expect(back).not.toHaveBeenCalled();
    swipe(frame, 105, 150); // 10 px экрана от края, ушёл на 90 px экрана
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("кусок просмотра не загрузился — свайп у кадра тоже работает", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
    const { back, open, loads } = await mount("fail-once");
    open("a.pdf");
    await waitFor(() => expect(loads()).toBe(1));
    await waitFor(() => expect(screen.getByRole("dialog", { name: "a.pdf" })).not.toHaveAttribute("data-kw-loading"));
    swipe(screen.getByRole("dialog", { name: "a.pdf" }), 10, 120);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("в приложении «назад» от края даёт WebKit, а во вкладке браузера — сам браузер: кадр сам не закрывается", async () => {
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5, standalone: true });
    vi.stubGlobal("Capacitor", { isNativePlatform: () => true });
    const app = await mount("pending");
    app.open("a.pdf");
    swipe(screen.getByRole("dialog", { name: "a.pdf" }), 10, 120);
    expect(app.back).not.toHaveBeenCalled();
    cleanup();

    vi.unstubAllGlobals();
    vi.stubGlobal("navigator", { userAgent: IPHONE, maxTouchPoints: 5 });
    const tab = await mount("pending");
    tab.open("b.pdf");
    swipe(screen.getByRole("dialog", { name: "b.pdf" }), 10, 120);
    expect(tab.back).not.toHaveBeenCalled();
  });
});
