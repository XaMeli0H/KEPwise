// Раздел «список + карточка» на ПК (спек 03.10, этап 2): колонка слева с xl,
// пустой слот схлопывается по :empty, «назад» — только с xl (на lg его ставит оболочка).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { I18nProvider } from "@/lib/i18n/context";
import { messagesFor } from "@/lib/i18n/messages";

let pathname = "/employees/abc";
vi.mock("next/navigation", () => ({
  usePathname: () => pathname,
  useRouter: () => ({ back: () => {}, refresh: () => {}, push: () => {}, replace: () => {} }),
}));

const { SplitView } = await import("./split-view");
const ru = messagesFor("ru");

function view(list: React.ReactNode) {
  return render(
    <I18nProvider locale="ru" messages={ru}>
      <SplitView list={list}>
        <p>карточка</p>
      </SplitView>
    </I18nProvider>,
  );
}

afterEach(() => {
  cleanup();
  pathname = "/employees/abc";
});

describe("SplitView", () => {
  it("колонка — aside с видимой полосой прокрутки, скрыт до xl и когда слот пуст", () => {
    const { container } = view(<span>список</span>);
    const aside = container.querySelector("aside")!;
    expect(aside).toHaveClass("desk-scroll", "hidden", "xl:flex", "xl:w-[420px]", "empty:hidden", "xl:pb-24");
    expect(screen.getByText("список").closest("aside")).toBe(aside);
    expect(screen.getByText("карточка")).toBeInTheDocument();
  });

  it("правая панель — контейнер со своей прокруткой и запасом под плавающие кнопки", () => {
    const { container } = view(<span>список</span>);
    const pane = screen.getByText("карточка").parentElement!;
    expect(pane).toHaveClass("lg:@container", "desk-scroll", "xl:overflow-y-auto", "xl:pb-28");
    expect(pane).not.toHaveClass("@container");
    expect(container.firstElementChild).toHaveClass("xl:flex", "xl:min-h-0", "xl:flex-1", "xl:-mx-6");
  });

  it("«назад» в панели — на вложенной странице и только с xl; на корне раздела нет", () => {
    view(null);
    const back = screen.getByRole("button", { name: ru.back });
    expect(back.closest(".hidden.xl\\:block")).not.toBeNull();
    cleanup();
    pathname = "/employees";
    view(null);
    expect(screen.queryByRole("button", { name: ru.back })).toBeNull();
  });
});

describe("SplitView — широкая страница", () => {
  it("/fleet/usage: ни колонки, ни своей панели прокрутки — страница как обычная", () => {
    pathname = "/fleet/usage";
    const { container } = view(<span>список</span>);
    expect(container.querySelector("aside")).toBeNull();
    expect(screen.queryByText("список")).toBeNull();
    expect(screen.getByText("карточка")).toBeInTheDocument();
    expect(container.querySelector(".desk-scroll")).toBeNull();
    expect(container.querySelector(".xl\\:-mx-6")).toBeNull();
  });
  it("/fleet/<id>: колонка есть", () => {
    pathname = "/fleet/abc";
    const { container } = view(<span>список</span>);
    expect(container.querySelector("aside")).not.toBeNull();
  });
});
