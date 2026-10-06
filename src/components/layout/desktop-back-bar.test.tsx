// Тонкая строка «назад» над содержимым на ПК (решение прогулки 03.10 № 9):
// шапки с кнопкой на ПК нет, а установленное приложение и iPad без браузерной
// кнопки «назад» всё равно должны возвращаться.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const back = vi.fn();
const replace = vi.fn();
let pathname = "/scheduling";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ back, replace, refresh: () => {}, push: () => {} }),
}));

// Navigation API: есть ли куда вернуться по истории вкладки.
function setCanGoBack(canGoBack: boolean | undefined) {
  Object.defineProperty(window, "navigation", {
    configurable: true,
    value: canGoBack === undefined ? undefined : { canGoBack },
  });
}

const { DesktopBackBar } = await import("./desktop-back-bar");
const ru = messagesFor("ru");

function bar(show: boolean, hideAtXl = false, className?: string) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <DesktopBackBar show={show} hideAtXl={hideAtXl} className={className} />
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  back.mockClear();
  replace.mockClear();
  pathname = "/scheduling";
  setCanGoBack(undefined);
});

describe("DesktopBackBar", () => {
  it("show=false — ничего не рисует", () => {
    const { container } = bar(false);
    expect(container).toBeEmptyDOMElement();
  });

  it("кнопка «Назад» зовёт router.back(), строка скрыта до lg", () => {
    setCanGoBack(true);
    const { container } = bar(true);
    expect(container.firstElementChild).toHaveClass("hidden", "lg:flex");
    fireEvent.click(screen.getByRole("button", { name: ru.back }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(container.firstElementChild).not.toHaveClass("xl:hidden");
  });

  it("в разделе с колонкой строка живёт только на lg: с xl её ставит панель карточки", () => {
    const { container } = bar(true, true);
    expect(container.firstElementChild).toHaveClass("lg:flex", "xl:hidden");
  });

  it("className добавляется к строке — панель карточки снимает им нижний отступ", () => {
    const { container } = bar(true, false, "xl:mb-0");
    expect(container.firstElementChild).toHaveClass("desk-back", "mb-3", "xl:mb-0");
  });
});

describe("DesktopBackBar с href — «назад» на уровень выше, а не по истории", () => {
  it("рисует ссылку на href и не трогает router.back()", () => {
    render(
      <I18nProvider locale="ru" messages={ru}>
        <DesktopBackBar show href="/employees" />
      </I18nProvider>,
    );
    const link = screen.getByRole("link", { name: ru.back });
    expect(link).toHaveAttribute("href", "/employees");
    fireEvent.click(link);
    expect(back).not.toHaveBeenCalled();
  });
});

describe("«назад» без истории — на уровень выше (страница из письма, push, QR)", () => {
  it("с карточки ДТП — в список ДТП, заменой адреса", () => {
    setCanGoBack(false);
    pathname = "/incidents/accidents/abc";
    bar(true);
    fireEvent.click(screen.getByRole("button", { name: ru.back }));
    expect(replace).toHaveBeenCalledWith("/incidents/accidents");
    expect(back).not.toHaveBeenCalled();
  });

  it("из раздела хаба — в «Инструменты»", () => {
    setCanGoBack(false);
    bar(true);
    fireEvent.click(screen.getByRole("button", { name: ru.back }));
    expect(replace).toHaveBeenCalledWith("/tools");
  });

  it("история есть — по истории, даже если выше есть куда подняться", () => {
    setCanGoBack(true);
    pathname = "/inventory/counts/abc";
    bar(true);
    fireEvent.click(screen.getByRole("button", { name: ru.back }));
    expect(back).toHaveBeenCalledTimes(1);
    expect(replace).not.toHaveBeenCalled();
  });

  it("без Navigation API — по длине истории (новая вкладка — одна запись)", () => {
    pathname = "/insurance/abc";
    bar(true);
    fireEvent.click(screen.getByRole("button", { name: ru.back }));
    // jsdom: history.length === 1 — как вкладка, открытая из письма.
    expect(replace).toHaveBeenCalledWith("/insurance");
  });
});
