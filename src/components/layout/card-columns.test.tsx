// Карточка в две колонки с оглавлением (спек 03.10, этап 2; задача 6):
// стопкой порядок = head, left, right, wide — ровно нынешний порядок
// телефона; две колонки — container query панели от 40rem; оглавление
// скрыто до lg, якоря ведут на id блоков.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { CardColumns } from "./card-columns";
import { CardToc } from "./card-toc";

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
    // jsdom без IntersectionObserver: оглавление обязано работать и без него.
    vi.stubGlobal("IntersectionObserver", undefined);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("ряд якорей на id блоков, скрыт до lg", () => {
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

  it("без пунктов не рендерится", () => {
    const { container } = render(<CardToc items={[]} />);
    expect(container.firstElementChild).toBeNull();
  });
});
