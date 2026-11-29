// Кадр на месте просмотра, пока его код ещё в пути или не загрузился (спек 2026-11-28 § 6.4,
// анти-цели § 2): сразу имя файла, ✕ и «Открываю…»; не загрузился — «Не получилось показать
// файл.», а не пустой экран. На ярлыке iPhone системного «назад» нет: ✕ и Esc — тот же путь, что
// у просмотра (шаг назад, popstate закрывает, запрос отменён); страница под кадром — inert, щипок
// по кадру её не увеличивает.
//
// Каждый тест сам решает, что с куском просмотра (динамический импорт ./file-viewer): подвешен
// или падает один раз. Модули свежие на каждый тест (vi.resetModules + vi.doMock: так заменяется
// и кусок, уже пришедший в прошлом тесте) — от порядка тестов ничего не зависит.
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { messagesFor } from "@/lib/i18n/messages";

vi.mock("next/navigation", () => ({
  usePathname: () => "/employees/a",
  useRouter: () => ({ refresh: () => {} }),
}));

const ru = messagesFor("ru");

/** Свежие хост, состояние и словарь и свой кусок просмотра: подвешен (до `release`) или падает
 *  при первой загрузке. */
async function mount(chunk: "pending" | "fail-once") {
  const load = { calls: 0, released: false, wake: () => {} };
  vi.resetModules();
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
});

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

describe("FileViewerHost: кусок просмотра не загрузился", () => {
  it("«Не получилось показать файл.» и ✕ через «назад», а не пустой экран; следующее открытие показывает просмотр", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const { store, back, open, pop, loads } = await mount("fail-once");
    const view = open("a.pdf");
    expect(await screen.findByRole("alert")).toHaveTextContent("Не получилось показать файл.");
    // Не ожидание: сторож зависаний не должен его «лечить»
    expect(screen.getByRole("dialog", { name: "a.pdf" })).not.toHaveAttribute("data-kw-loading");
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
});
