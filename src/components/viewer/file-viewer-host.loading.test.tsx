// Первое открытие, пока код просмотра ещё в пути (спек 2026-11-28 § 6.4, анти-цель § 2): сразу имя
// файла, ✕ и «Открываю…» — на ярлыке iPhone системного «назад» нет, и кадр без видимого ✕ запер бы
// человека. ✕ — тот же путь, что у просмотра: шаг назад, popstate закрывает, запрос отменён.
// Динамический импорт экрана просмотра подвешен, пока тест его не отпустит (отдельный файл: в
// основном тесте модуль заглушки уже загружен и приходит сразу).
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { beginViewer, cancelViewer, getViewerState } from "@/lib/viewer/store";

vi.mock("next/navigation", () => ({
  usePathname: () => "/employees/a",
  useRouter: () => ({ refresh: () => {} }),
}));

const chunk = vi.hoisted(() => {
  let release = () => {};
  const ready = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { ready, release: () => release() };
});
vi.mock("./file-viewer", async () => {
  await chunk.ready;
  return {
    FileViewer: ({ state }: { state: { kind: string } }) => <div data-testid="viewer" data-kind={state.kind} />,
  };
});

import { FileViewerHost } from "./file-viewer-host";

const ru = messagesFor("ru");

function renderHost() {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <FileViewerHost />
    </I18nProvider>,
  );
}

/** Нажатие «открыть»: просмотр в «загрузке». */
function open(name: string) {
  let view = null as ReturnType<typeof beginViewer>;
  act(() => {
    view = beginViewer(name);
  });
  if (!view) throw new Error("хоста нет");
  return view;
}

afterEach(() => {
  cleanup();
  cancelViewer();
  vi.restoreAllMocks();
});

// Порядок важен: первый тест держит импорт подвешенным, второй его отпускает.
describe("FileViewerHost, пока код просмотра ещё грузится", () => {
  it("сразу имя файла, «Открываю…» и ✕; ✕ — шаг назад, popstate закрывает, запрос отменён", () => {
    renderHost();
    const back = vi.spyOn(window.history, "back").mockImplementation(() => {});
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
    expect(getViewerState()).toMatchObject({ kind: "loading" });
    act(() => {
      window.dispatchEvent(new PopStateEvent("popstate", { state: null }));
    });
    expect(getViewerState()).toEqual({ kind: "closed" });
    expect(view.signal.aborted).toBe(true);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("код пришёл — кадр сменяется просмотром, запись истории та же", async () => {
    renderHost();
    const push = vi.spyOn(window.history, "pushState");
    open("a.pdf");
    expect(screen.getByRole("dialog", { name: "a.pdf" })).toBeInTheDocument();
    chunk.release();
    expect(await screen.findByTestId("viewer")).toHaveAttribute("data-kind", "loading");
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(push).toHaveBeenCalledTimes(1);
  });
});
