// Фото сотрудника в шапке карточки открывается крупно; не загрузилось — инициалы без кнопки.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";
import { EmployeePhotoZoom } from "./employee-photo-zoom";

const ru = messagesFor("ru");
const SRC = "https://x.supabase.co/storage/v1/object/sign/p.jpg?t=1";

function show() {
  render(
    <I18nProvider locale="ru" messages={ru}>
      <EmployeePhotoZoom src={SRC} name="Ivan Petrov" seed="e1" />
    </I18nProvider>,
  );
}

beforeEach(() => {
  vi.stubGlobal(
    "ResizeObserver",
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  );
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe("EmployeePhotoZoom", () => {
  it("нажатие открывает диалог с тем же снимком, ✕ закрывает", () => {
    show();
    fireEvent.click(screen.getByRole("button", { name: ru.photoOpen }));
    const dialog = screen.getByRole("dialog");
    expect(dialog.querySelector("img")?.getAttribute("src")).toBe(SRC);
    fireEvent.click(screen.getByRole("button", { name: ru.photoClose }));
    // «назад» в jsdom приходит событием popstate
    fireEvent(window, new PopStateEvent("popstate"));
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("фото не загрузилось — инициалы и никакой кнопки", () => {
    show();
    fireEvent.error(screen.getByAltText("Ivan Petrov"));
    expect(screen.queryByRole("button", { name: ru.photoOpen })).toBeNull();
    expect(screen.getByText("IP")).toBeTruthy();
  });
});
