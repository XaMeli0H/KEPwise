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
    // Кнопка в DOM первая — до неё с клавиатуры один Tab.
    expect(screen.getByText("карточка").parentElement!.querySelector("button")).toBe(back);
    cleanup();
    pathname = "/employees";
    view(null);
    expect(screen.queryByRole("button", { name: ru.back })).toBeNull();
  });
});

describe("SplitView — широкая страница", () => {
  it("/fleet/usage: колонка остаётся в дереве, но спрятана; панели прокрутки и полей нет — страница как обычная", () => {
    pathname = "/fleet/usage";
    const { container } = view(<span>список</span>);
    // Aside не размонтирован: текст поиска и фильтр колонки переживают
    // «⋯ → Ведомость → Назад» (ревью стыков 04.10, S2).
    const aside = container.querySelector("aside")!;
    expect(aside).not.toBeNull();
    expect(aside).toHaveClass("hidden");
    expect(aside).not.toHaveClass("xl:flex");
    expect(screen.getByText("список").closest("aside")).toBe(aside);
    expect(screen.getByText("карточка")).toBeInTheDocument();
    expect(container.querySelector(".desk-scroll:not(aside)")).toBeNull();
    expect(container.querySelector(".split-pane")).toBeNull();
    expect(container.querySelector(".xl\\:-mx-6")).toBeNull();
    expect(screen.queryByRole("button", { name: ru.back })).toBeNull();
  });
  it("/fleet/<id>: колонка есть и видна с xl", () => {
    pathname = "/fleet/abc";
    const { container } = view(<span>список</span>);
    expect(container.querySelector("aside")).toHaveClass("hidden", "xl:flex");
  });
});

describe("SplitView — «назад» в одну линию с первой строкой страницы (M1)", () => {
  it("с xl обёртка «назад» — поплавок слева без нижнего отступа у строки", () => {
    view(null);
    const back = screen.getByRole("button", { name: ru.back });
    const row = back.parentElement!;
    expect(row).toHaveClass("desk-back", "xl:mb-0");
    expect(row.parentElement).toHaveClass("hidden", "xl:block", "xl:float-left", "xl:mr-3", "xl:-mb-1");
    // До xl ничего не плавает: телефон не меняется.
    expect(row.parentElement!.className).not.toMatch(/(^|\s)float-left/);
  });
});
