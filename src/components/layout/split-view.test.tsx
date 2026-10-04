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
  it("колонка — aside без своей прокрутки (прокручиваются строки внутри списка), скрыт до xl и когда слот пуст", () => {
    const { container } = view(<span>список</span>);
    const aside = container.querySelector("aside")!;
    expect(aside).toHaveClass("hidden", "xl:flex", "flex-col", "xl:overflow-hidden", "xl:w-[420px]", "empty:hidden");
    // Запас под кнопки чата и тонкая полоса — у контейнера строк, не у aside (04.10).
    expect(aside).not.toHaveClass("overflow-y-auto", "desk-scroll", "xl:pb-24");
    expect(screen.getByText("список").closest("aside")).toBe(aside);
    expect(screen.getByText("карточка")).toBeInTheDocument();
  });

  it("правая панель — контейнер со своей прокруткой и запасом под плавающие кнопки", () => {
    const { container } = view(<span>список</span>);
    // Содержимое лежит в обёртке с ограничением ширины (04.10: на широком
    // мониторе карточка и обзор не шире ~1300 px, по центру), сама панель — над ней.
    const wrap = screen.getByText("карточка").parentElement!;
    expect(wrap).toHaveClass("xl:mx-auto", "xl:w-full", "xl:max-w-6xl");
    const pane = wrap.parentElement!;
    expect(pane).toHaveClass("lg:@container", "desk-scroll", "xl:overflow-y-auto", "xl:pb-28");
    expect(pane).not.toHaveClass("@container");
    expect(container.firstElementChild).toHaveClass("xl:flex", "xl:min-h-0", "xl:flex-1", "xl:-mx-6");
  });

  it("«назад» в панели — на вложенной странице и только с xl; на корне раздела нет", () => {
    view(null);
    // «Назад» в разделе с колонкой — ссылка на уровень выше (04.10), не история браузера.
    const back = screen.getByRole("link", { name: ru.back });
    expect(back).toHaveAttribute("href", "/employees");
    expect(back.closest(".hidden.xl\\:block")).not.toBeNull();
    // Ссылка в DOM первая — до неё с клавиатуры один Tab.
    expect(screen.getByText("карточка").parentElement!.parentElement!.querySelector("a")).toBe(back);
    cleanup();
    pathname = "/employees";
    view(null);
    expect(screen.queryByRole("link", { name: ru.back })).toBeNull();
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
  it("широкая колонка автопарка: 460 px на 1280 и 560 px от 1440", () => {
    pathname = "/fleet/abc";
    const { container } = render(
      <I18nProvider locale="ru" messages={ru}>
        <SplitView list={<span>список</span>} listWidth="wide">
          <p>карточка</p>
        </SplitView>
      </I18nProvider>,
    );
    const aside = container.querySelector("aside")!;
    expect(aside).toHaveClass("xl:w-[460px]", "min-[1440px]:w-[560px]");
    expect(aside).not.toHaveClass("xl:w-[420px]");
  });
});

describe("SplitView — «назад» в одну линию с первой строкой страницы (M1)", () => {
  it("с xl обёртка «назад» — поплавок слева без нижнего отступа у строки", () => {
    view(null);
    const back = screen.getByRole("link", { name: ru.back });
    const row = back.parentElement!;
    expect(row).toHaveClass("desk-back", "xl:mb-0");
    expect(row.parentElement).toHaveClass("hidden", "xl:block", "xl:float-left", "xl:mr-3", "xl:-mb-1");
    // До xl ничего не плавает: телефон не меняется.
    expect(row.parentElement!.className).not.toMatch(/(^|\s)float-left/);
  });
});
