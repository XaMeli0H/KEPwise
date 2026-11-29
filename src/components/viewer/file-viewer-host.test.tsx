// Хост просмотра (спек 2026-11-28 § 6.4): одна запись истории на открытие; «назад» закрывает
// просмотр и отменяет запрос, а адрес под ним тот же; ✕ — шаг назад; другая страница и уход
// хоста отменяют без шагов по истории; закрытие кодом снимает свою запись, только если она
// сверху. Экран просмотра — заглушка: pdf.js здесь не нужен. Состояние — настоящее.
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { installHistoryLedger, uninstallHistoryLedger } from "@/components/layout/history-ledger";
import { registerShellRefresh } from "@/components/layout/use-leave";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { beginViewer, cancelViewer, closeViewer, getViewerState, showError, showFile } from "@/lib/viewer/store";

const nav = vi.hoisted(() => ({ pathname: "/employees/a", refresh: vi.fn() }));
vi.mock("next/navigation", () => ({
  usePathname: () => nav.pathname,
  useRouter: () => ({ refresh: nav.refresh }),
}));

const ui = vi.hoisted(() => ({ broken: false }));
vi.mock("./file-viewer", () => ({
  FileViewer: ({ state, onClose, onRefresh }: { state: { kind: string }; onClose: () => void; onRefresh: () => void }) => {
    if (ui.broken) throw new Error("viewer crashed");
    return (
      <div data-testid="viewer" data-kind={state.kind}>
        <button onClick={onClose}>close</button>
        <button onClick={onRefresh}>refresh</button>
      </div>
    );
  },
}));

import { FileViewerHost } from "./file-viewer-host";

const CLOSED = { kind: "closed" };
const ru = messagesFor("ru");
const pdf =new File(["%PDF-1.7"], "a.pdf", { type: "application/pdf" });

/** Нажатие «открыть»: просмотр в «загрузке». */
function open(name = "a.pdf") {
  let view = null as ReturnType<typeof beginViewer>;
  act(() => {
    view = beginViewer(name);
  });
  if (!view) throw new Error("хоста нет");
  return view;
}

/** «Назад» браузера — так его видит страница. */
function pop() {
  act(() => {
    window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
  });
}

/** Шаг назад подменён: popstate тест посылает сам, когда нужно. */
const stubBack = () => vi.spyOn(window.history, "back").mockImplementation(() => {});

beforeEach(() => {
  nav.pathname = "/employees/a";
  ui.broken = false;
});

afterEach(() => {
  cleanup();
  cancelViewer();
  vi.restoreAllMocks();
  nav.refresh.mockReset();
});

describe("FileViewerHost", () => {
  it("пока хост на странице — просмотр открывается; ушёл (выход на /login) — запрос отменён, история не тронута", async () => {
    const back = stubBack();
    const { unmount } = render(<FileViewerHost />);
    const view = open();
    expect(await screen.findByTestId("viewer")).toHaveAttribute("data-kind", "loading");
    unmount();
    expect(view.signal.aborted).toBe(true);
    expect(getViewerState()).toEqual(CLOSED);
    expect(back).not.toHaveBeenCalled();
    expect(beginViewer("b.pdf")).toBeNull();
  });

  it("closed → loading кладёт одну запись без адреса; loading → open того же seq второй не кладёт", async () => {
    render(<FileViewerHost />);
    const push = vi.spyOn(window.history, "pushState");
    const before = window.location.href;
    const view = open();
    expect(push).toHaveBeenCalledTimes(1);
    // Ровно два аргумента: с адресом Next счёл бы запись переходом (ACTION_RESTORE) и вытеснил
    // незавершённое обновление или переход
    expect(push.mock.calls[0]).toEqual([{ kwViewer: view.seq }, ""]);
    expect(push.mock.calls[0]).toHaveLength(2);
    expect(window.location.href).toBe(before);
    act(() => {
      showFile(view.seq, pdf, "pdf", null);
    });
    expect(push).toHaveBeenCalledTimes(1);
    expect(await screen.findByTestId("viewer")).toHaveAttribute("data-kind", "open");
  });

  it("«назад» во время загрузки — запрос отменён, просмотр закрыт, адрес прежний", async () => {
    render(<FileViewerHost />);
    const before = window.location.href;
    const view = open();
    // Настоящий шаг назад jsdom: снимает нашу запись и шлёт popstate
    window.history.back();
    await waitFor(() => expect(getViewerState()).toEqual(CLOSED));
    expect(view.signal.aborted).toBe(true);
    expect(window.location.href).toBe(before);
    expect(screen.queryByTestId("viewer")).toBeNull();
  });

  it("✕ — шаг назад; просмотр закрывает его popstate", async () => {
    render(<FileViewerHost />);
    const back = stubBack();
    const view = open();
    fireEvent.click(await screen.findByRole("button", { name: "close" }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(getViewerState()).toMatchObject({ kind: "loading" });
    pop();
    expect(getViewerState()).toEqual(CLOSED);
    expect(view.signal.aborted).toBe(true);
    expect(screen.queryByTestId("viewer")).toBeNull();
  });

  it("два нажатия ✕ подряд — один шаг назад, второе закрывает сразу", async () => {
    render(<FileViewerHost />);
    const back = stubBack();
    open();
    const close = await screen.findByRole("button", { name: "close" });
    fireEvent.click(close);
    fireEvent.click(close);
    expect(back).toHaveBeenCalledTimes(1);
    expect(getViewerState()).toEqual(CLOSED);
    // popstate того шага приходит при закрытом просмотре
    pop();
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("два быстрых открытия — одна запись; ✕ снимает её", async () => {
    render(<FileViewerHost />);
    const push = vi.spyOn(window.history, "pushState");
    const back = stubBack();
    const first = open("a.pdf");
    const second = open("b.pdf");
    expect(first.signal.aborted).toBe(true);
    expect(push).toHaveBeenCalledTimes(1);
    fireEvent.click(await screen.findByRole("button", { name: "close" }));
    expect(back).toHaveBeenCalledTimes(1);
    pop();
    expect(second.signal.aborted).toBe(true);
    expect(getViewerState()).toEqual(CLOSED);
  });

  it("другая страница — запрос отменён без шага назад", async () => {
    const { rerender } = render(<FileViewerHost />);
    const back = stubBack();
    const view = open();
    await screen.findByTestId("viewer");
    nav.pathname = "/fleet";
    rerender(<FileViewerHost />);
    expect(view.signal.aborted).toBe(true);
    expect(getViewerState()).toEqual(CLOSED);
    expect(back).not.toHaveBeenCalled();
  });

  it("закрыли кодом (файл ушёл в системный просмотр) — своя запись сверху снимается, её popstate ничего не делает", () => {
    render(<FileViewerHost />);
    const back = stubBack();
    const view = open();
    act(() => closeViewer(view.seq));
    expect(back).toHaveBeenCalledTimes(1);
    expect(view.signal.aborted).toBe(false);
    pop();
    expect(getViewerState()).toEqual(CLOSED);
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("запоздалый popstate прошлого закрытия кодом не закрывает просмотр, открытый следом", () => {
    render(<FileViewerHost />);
    stubBack();
    const first = open("a.pdf");
    act(() => closeViewer(first.seq));
    open("b.pdf");
    pop(); // шаг назад от закрытия «a.pdf» пришёл, когда «b.pdf» уже открыт со своей записью
    expect(getViewerState().kind).not.toBe("closed");
    pop(); // а настоящий «назад» человека закрывает
    expect(getViewerState()).toEqual(CLOSED);
  });

  it("закрыли кодом, а сверху чужая запись — история не тронута", () => {
    render(<FileViewerHost />);
    const back = stubBack();
    const view = open();
    window.history.pushState({ other: true }, "", window.location.href);
    act(() => closeViewer(view.seq));
    expect(getViewerState()).toEqual(CLOSED);
    expect(back).not.toHaveBeenCalled();
  });

  it("popstate при закрытом просмотре ничего не делает", () => {
    render(<FileViewerHost />);
    const push = vi.spyOn(window.history, "pushState");
    const back = stubBack();
    pop();
    expect(getViewerState()).toEqual(CLOSED);
    expect(push).not.toHaveBeenCalled();
    expect(back).not.toHaveBeenCalled();
    expect(nav.refresh).not.toHaveBeenCalled();
    // и следующее открытие — как обычно
    open();
    expect(push).toHaveBeenCalledTimes(1);
  });

  it("«Обновить» в ошибке — закрытие шагом назад, затем router.refresh()", async () => {
    render(<FileViewerHost />);
    const back = stubBack();
    const view = open();
    act(() => {
      showError(view.seq, "viewerLinkExpired", true);
    });
    fireEvent.click(await screen.findByRole("button", { name: "refresh" }));
    expect(back).toHaveBeenCalledTimes(1);
    // Обновление — после «назад», не раньше: восстановление Next его бы сбросило
    expect(nav.refresh).not.toHaveBeenCalled();
    pop();
    expect(getViewerState()).toEqual(CLOSED);
    await waitFor(() => expect(nav.refresh).toHaveBeenCalledTimes(1));
  });

  it("«Обновить» перечитывает страницу устойчивым обновлением оболочки (settledRefresh), а не голым router.refresh() (QA U3)", async () => {
    const shellRefresh = vi.fn();
    const off = registerShellRefresh(shellRefresh);
    try {
      render(<FileViewerHost />);
      const back = stubBack();
      const view = open();
      act(() => {
        showError(view.seq, "viewerLinkExpired", true);
      });
      fireEvent.click(await screen.findByRole("button", { name: "refresh" }));
      expect(back).toHaveBeenCalledTimes(1);
      pop();
      await waitFor(() => expect(shellRefresh).toHaveBeenCalledTimes(1));
      expect(nav.refresh).not.toHaveBeenCalled();

      // Своей записи сверху нет — сразу, тем же путём
      const next = open();
      act(() => {
        showError(next.seq, "viewerLinkExpired", true);
      });
      window.history.pushState({ other: true }, "", window.location.href);
      fireEvent.click(await screen.findByRole("button", { name: "refresh" }));
      expect(shellRefresh).toHaveBeenCalledTimes(2);
      expect(nav.refresh).not.toHaveBeenCalled();
    } finally {
      off();
    }
  });

  it("«Обновить», когда своей записи сверху нет, — закрытие и router.refresh() сразу", async () => {
    render(<FileViewerHost />);
    const back = stubBack();
    const view = open();
    act(() => {
      showError(view.seq, "viewerLinkExpired", true);
    });
    window.history.pushState({ other: true }, "", window.location.href);
    fireEvent.click(await screen.findByRole("button", { name: "refresh" }));
    expect(back).not.toHaveBeenCalled();
    expect(getViewerState()).toEqual(CLOSED);
    expect(nav.refresh).toHaveBeenCalledTimes(1);
  });

  it("экран просмотра упал — оболочка цела, вместо пустоты кадр с ✕ через «назад»: пока файл в пути — «Открываю…», пришёл — «Не получилось показать файл.» и «Скачать»; следующее открытие показывает просмотр", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    ui.broken = true;
    render(
      <I18nProvider locale="ru" messages={ru}>
        <p>shell</p>
        <FileViewerHost />
      </I18nProvider>,
    );
    const back = stubBack();
    const view = open("a.pdf");
    expect(await screen.findByRole("status")).toHaveTextContent("Открываю…");
    expect(screen.getByRole("dialog", { name: "a.pdf" })).not.toHaveAttribute("data-kw-loading");
    expect(screen.getByText("shell")).toBeInTheDocument();
    act(() => {
      showFile(view.seq, pdf, "pdf", null);
    });
    expect(screen.getByRole("alert")).toHaveTextContent("Не получилось показать файл.");
    expect(screen.getByRole("button", { name: ru.viewerDownload })).toBeInTheDocument();
    // Не закрыт молча: просмотр открыт, пока человек не нажмёт ✕
    expect(getViewerState()).toMatchObject({ kind: "open" });
    fireEvent.click(screen.getByRole("button", { name: "Закрыть" }));
    expect(back).toHaveBeenCalledTimes(1);
    pop();
    expect(getViewerState()).toEqual(CLOSED);
    expect(view.signal.aborted).toBe(true);
    ui.broken = false;
    open("b.pdf");
    expect(await screen.findByTestId("viewer")).toHaveAttribute("data-kind", "loading");
  });
});

describe("FileViewerHost с книгой истории (как в приложении)", () => {
  beforeEach(() => {
    window.sessionStorage.clear();
    installHistoryLedger();
  });
  afterEach(() => uninstallHistoryLedger());

  it("router.refresh() стёр метку записи (Next переписал её state) — ✕ всё равно шагает назад", async () => {
    render(<FileViewerHost />);
    const back = stubBack();
    open();
    // Так HistoryUpdater Next после router.refresh(): своё дерево вместо state, чужие метки стёрты
    window.history.replaceState({ __NA: true }, "");
    expect((window.history.state as { kwViewer?: number }).kwViewer).toBeUndefined();
    fireEvent.click(await screen.findByRole("button", { name: "close" }));
    expect(back).toHaveBeenCalledTimes(1);
  });

  it("сверху чужая запись (режим выбора) — ✕ закрывает сам, без шага назад", async () => {
    render(<FileViewerHost />);
    const back = stubBack();
    const view = open();
    window.history.pushState({ kwBulk: true }, "", window.location.href);
    fireEvent.click(await screen.findByRole("button", { name: "close" }));
    expect(back).not.toHaveBeenCalled();
    expect(getViewerState()).toEqual(CLOSED);
    expect(view.signal.aborted).toBe(true);
  });
});
