// Тонкая строка «назад» над содержимым на ПК (решение прогулки 03.10 № 9):
// шапки с кнопкой на ПК нет, а установленное приложение и iPad без браузерной
// кнопки «назад» всё равно должны возвращаться.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

const back = vi.fn();
vi.mock("next/navigation", () => ({
  usePathname: () => "/scheduling",
  useRouter: () => ({ back, refresh: () => {}, push: () => {} }),
}));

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
});

describe("DesktopBackBar", () => {
  it("show=false — ничего не рисует", () => {
    const { container } = bar(false);
    expect(container).toBeEmptyDOMElement();
  });

  it("кнопка «Назад» зовёт router.back(), строка скрыта до lg", () => {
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
