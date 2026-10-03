// Карточка в две колонки с оглавлением (спек 03.10, этап 2; задача 6):
// стопкой порядок = head, left, right, wide — ровно нынешний порядок
// телефона; две колонки — container query панели от 40rem; оглавление
// скрыто до lg, якоря ведут на id блоков.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardColumns } from "./card-columns";

let pathname = "/employees/a";
vi.mock("next/navigation", () => ({ usePathname: () => pathname }));
const { CardToc } = await import("./card-toc");

afterEach(cleanup);

describe("CardColumns", () => {
  it("стопкой порядок текста в DOM — head, left, right, wide", () => {
    const { container } = render(
      <CardColumns
        className="space-y-4"
        head={<p>шапка</p>}
        left={
          <>
            <section>левый 1</section>
            <section>левый 2</section>
          </>
        }
        right={<section>правый</section>}
        wide={<section>широкий</section>}
      />,
    );
    const texts = [...container.querySelectorAll("p, section")].map((el) => el.textContent);
    expect(texts).toEqual(["шапка", "левый 1", "левый 2", "правый", "широкий"]);
  });

  it("контейнер колонок — сетка в две колонки от 40rem панели, стопкой space-y-4", () => {
    render(<CardColumns head={<p>шапка</p>} left={<section>л</section>} right={<section>п</section>} />);
    const grid = screen.getByText("л").parentElement!.parentElement!;
    expect(grid).toHaveClass(
      "space-y-4",
      "@min-[40rem]:grid",
      "@min-[40rem]:grid-cols-2",
      "@min-[40rem]:items-start",
      "@min-[40rem]:gap-4",
      "@min-[40rem]:space-y-0",
      // Колонка без блоков схлопывается, соседняя — во всю ширину.
      "@min-[40rem]:has-[>:empty]:grid-cols-1",
    );
    expect(screen.getByText("л").parentElement).toHaveClass("space-y-4", "empty:hidden");
    expect(screen.getByText("п").parentElement).toHaveClass("space-y-4", "empty:hidden");
    // Шапка — вне сетки, на всю ширину.
    expect(screen.getByText("шапка").parentElement).toBe(grid.parentElement);
  });

  it("класс корня — от страницы (space-y-4 у сотрудника, ничего у машины); без wide третьего слота нет", () => {
    const { container } = render(
      <CardColumns className="space-y-4" head={<p>шапка</p>} left={<section>л</section>} right={<section>п</section>} />,
    );
    expect(container.firstElementChild).toHaveClass("space-y-4");
    // head, сетка — и больше ничего.
    expect(container.firstElementChild!.children).toHaveLength(2);
  });
});

describe("CardToc", () => {
  beforeEach(() => {
    // jsdom без IntersectionObserver и scrollIntoView: оглавление обязано работать и без них.
    vi.stubGlobal("IntersectionObserver", undefined);
    Element.prototype.scrollIntoView = vi.fn();
    window.history.replaceState(null, "", window.location.pathname);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    window.history.replaceState(null, "", window.location.pathname);
  });

  it("ряд якорей на id блоков, скрыт до lg; в одну колонку — одна строка с прокруткой, в две — с переносом", () => {
    render(
      <CardToc
        items={[
          { id: "emp-docs", label: "Документы" },
          { id: "emp-history", label: "История" },
        ]}
      />,
    );
    const nav = screen.getByRole("navigation");
    expect(nav).toHaveClass("hidden", "lg:flex");
    // Прокручивается внутренний ряд, не липкий nav (Chrome сдвигает scrollLeft
    // липкого контейнера вслед за прокруткой панели).
    const row = screen.getAllByRole("link")[0].parentElement!;
    expect(row.parentElement).toBe(nav);
    expect(nav).not.toHaveClass("overflow-x-auto");
    expect(row).toHaveClass(
      "flex-nowrap",
      "overflow-x-auto",
      "no-scrollbar",
      "min-w-0",
      "@min-[40rem]:flex-wrap",
      "@min-[40rem]:overflow-visible",
    );
    for (const a of screen.getAllByRole("link")) expect(a).toHaveClass("whitespace-nowrap", "shrink-0");
    const links = screen.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["#emp-docs", "#emp-history"]);
    expect(links.map((a) => a.textContent)).toEqual(["Документы", "История"]);
  });

  it("клик по пункту прокручивает к блоку внутри панели и делает пункт текущим", () => {
    render(
      <div>
        <CardToc
          items={[
            { id: "b1", label: "Один" },
            { id: "b2", label: "Два" },
          ]}
        />
        <section id="b1">один</section>
        <section id="b2">два</section>
      </div>,
    );
    const target = document.getElementById("b2")!;
    const scroll = vi.fn();
    target.scrollIntoView = scroll;
    const link = screen.getByRole("link", { name: "Два" });
    fireEvent.click(link);
    expect(scroll).toHaveBeenCalledWith(expect.objectContaining({ behavior: "smooth", block: "start" }));
    expect(link).toHaveAttribute("aria-current", "location");
    expect(screen.getByRole("link", { name: "Один" })).not.toHaveAttribute("aria-current");
    // Конец плавной прокрутки — одна точная доводка без анимации (стекло
    // раскрывает карточки-заглушки по ходу и сдвигает цель).
    fireEvent(window, new Event("scrollend"));
    expect(scroll).toHaveBeenCalledTimes(2);
    expect(scroll).toHaveBeenLastCalledWith({ block: "start" });
    fireEvent(window, new Event("scrollend"));
    expect(scroll).toHaveBeenCalledTimes(2);
  });

  it("липкое у кромки панели с lg, гасит её внутренний отступ", () => {
    render(<CardToc items={[{ id: "x", label: "Икс" }]} />);
    expect(screen.getByRole("navigation")).toHaveClass("sticky", "lg:-top-6", "xl:-top-4", "card-toc");
  });

  it("переход на другую карточку тем же экземпляром сбрасывает закреплённый пункт", () => {
    const items = [
      { id: "b1", label: "Один" },
      { id: "b2", label: "Два" },
    ];
    const { rerender } = render(
      <div>
        <CardToc items={items} />
        <section id="b1">один</section>
        <section id="b2">два</section>
      </div>,
    );
    document.getElementById("b2")!.scrollIntoView = vi.fn();
    fireEvent.click(screen.getByRole("link", { name: "Два" }));
    expect(screen.getByRole("link", { name: "Два" })).toHaveAttribute("aria-current", "location");
    // Мягкий переход: новый адрес без якоря (щелчок записал #b2 в прежний).
    pathname = "/employees/b";
    window.history.replaceState(null, "", "/employees/b");
    rerender(
      <div>
        <CardToc items={items} />
        <section id="b1">один</section>
        <section id="b2">два</section>
      </div>,
    );
    expect(screen.getByRole("link", { name: "Два" })).not.toHaveAttribute("aria-current");
    pathname = "/employees/a";
  });

  it("перетаскивание полосы прокрутки (pointerdown) снимает закрепление, как и колесо", () => {
    render(
      <div>
        <CardToc items={[{ id: "b1", label: "Один" }, { id: "b2", label: "Два" }]} />
        <section id="b1">один</section>
        <section id="b2">два</section>
      </div>,
    );
    const scroll = vi.fn();
    document.getElementById("b2")!.scrollIntoView = scroll;
    fireEvent.click(screen.getByRole("link", { name: "Два" }));
    expect(scroll).toHaveBeenCalledTimes(1);
    // Человек взялся за полосу прокрутки — закрепление и доводка снимаются:
    // scrollend после этого к блоку уже не возвращает.
    fireEvent(window, new Event("pointerdown"));
    fireEvent(window, new Event("scrollend"));
    expect(scroll).toHaveBeenCalledTimes(1);
  });

  it("адрес с якорем при заходе: блок прокручивается в вид сразу и пункт текущий", () => {
    window.location.hash = "#b2";
    render(
      <div>
        <section id="b1">один</section>
        <section id="b2">два</section>
        <CardToc items={[{ id: "b1", label: "Один" }, { id: "b2", label: "Два" }]} />
      </div>,
    );
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledTimes(1);
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: "start" });
    expect(screen.getByRole("link", { name: "Два" })).toHaveAttribute("aria-current", "location");
  });

  it("якорь в адресе не из списка — ничего не прокручивает", () => {
    window.location.hash = "#emp-main";
    render(
      <div>
        <section id="emp-main">шапка</section>
        <CardToc items={[{ id: "b1", label: "Один" }]} />
      </div>,
    );
    expect(Element.prototype.scrollIntoView).not.toHaveBeenCalled();
  });

  it("без пунктов не рендерится", () => {
    const { container } = render(<CardToc items={[]} />);
    expect(container.firstElementChild).toBeNull();
  });
});
