// Раздел «список + карточка» на ПК (спек 03.10, этап 2): колонка слева с xl,
// пустой слот схлопывается по :empty, «назад» — только с xl (на lg его ставит оболочка).
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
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
    expect(aside).toHaveClass("hidden", "xl:flex", "flex-col", "xl:overflow-hidden", "xl:w-[380px]", "2xl:w-[420px]", "empty:hidden");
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
  it("широкая колонка автопарка: 420 px на 1280–1535 и 560 px от 1536 (2xl)", () => {
    pathname = "/fleet/abc";
    const { container } = render(
      <I18nProvider locale="ru" messages={ru}>
        <SplitView list={<span>список</span>} listWidth="wide">
          <p>карточка</p>
        </SplitView>
      </I18nProvider>,
    );
    const aside = container.querySelector("aside")!;
    expect(aside).toHaveClass("xl:w-[420px]", "2xl:w-[560px]");
    expect(aside).not.toHaveClass("xl:w-[380px]");
  });
});

describe("SplitView — «назад» с xl: в линию с первой строкой страницы или своей строкой (M1, 06.10)", () => {
  it("обёртка «назад» сама не плавает: поплавок включает только CSS по помеченной строке страницы", () => {
    view(null);
    const back = screen.getByRole("link", { name: ru.back });
    const row = back.parentElement!;
    expect(row).toHaveClass("desk-back", "mb-3");
    const wrap = row.parentElement!;
    expect(wrap).toHaveClass("split-back", "hidden", "xl:block");
    // Безусловный поплавок сдвигал вправо коробку карточки у зрителя без «⋯» (прод, 06.10).
    expect(wrap.className).not.toMatch(/float/);
    expect(wrap.parentElement).toHaveClass("split-pane");
  });

  it("globals.css: поплавок — только с xl и только при непустой `.split-lead` в панели", () => {
    const css = readFileSync(resolve(process.cwd(), "src/app/globals.css"), "utf8");
    const block = css.match(/@media \(min-width: 1280px\) \{\s*\.split-pane:has\(\.split-lead:not\(:empty\)\) > \.split-back \{[^}]*\}/);
    expect(block, "правило поплавка «Назад» пропало из globals.css").not.toBeNull();
    expect(block![0]).toMatch(/float: left/);
    expect(css).toMatch(/\.split-pane:has\(\.split-lead:not\(:empty\)\) > \.split-back > \.desk-back \{\s*margin-bottom: 0;/);
  });
});
