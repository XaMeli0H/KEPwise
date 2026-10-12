// График трендов дашбордов: SVG, пустой месяц (null) без подписи «0»,
// шкала круглыми шагами, «сейчас N» справа, стопка = сумма серий.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { trendMonths } from "@/lib/dashboard/months";
import { TrendChart } from "./trend-chart";

afterEach(cleanup);

const months = trendMonths("2026-09-30", 13);
const base = { months, nowLabel: "сейчас", locale: "ru" as const };

describe("TrendChart", () => {
  it("null — пустой месяц: столбика и подписи «0» нет, шкала 0 20 40 60, есть «сейчас 56»", () => {
    const values: (number | null)[] = [null, null, ...Array(10).fill(30), 56];
    const { container } = render(
      <TrendChart {...base} title="Численность" series={[{ key: "h", label: "Люди", values, className: "fill-accent" }]} />,
    );
    // 11 столбиков из 13 месяцев
    expect(container.querySelectorAll("rect[data-bar]")).toHaveLength(11);
    const labels = [...container.querySelectorAll("text[data-tick]")].map((n) => n.textContent);
    expect(labels).toEqual(["0", "20", "40", "60"]);
    // «0» встречается только на оси: у пустых месяцев подписи нет
    expect(screen.getAllByText("0")).toHaveLength(1);
    expect(screen.getByText("сейчас 56")).toBeInTheDocument();
    expect(container.querySelector("svg[role=img]")?.getAttribute("aria-label")).toContain("сейчас 56");
  });

  it("nowIndex — число справа из указанного столбика, а не из последнего (календарный год)", () => {
    const values: (number | null)[] = [...Array(10).fill(21), 25, null, null];
    const { rerender } = render(
      <TrendChart {...base} nowIndex={10} title="Год" series={[{ key: "h", label: "Люди", values, className: "fill-accent" }]} />,
    );
    expect(screen.getByText("сейчас 25")).toBeInTheDocument();
    // Без nowIndex — как раньше: последний месяц пуст, подписи нет.
    rerender(<TrendChart {...base} title="Год" series={[{ key: "h", label: "Люди", values, className: "fill-accent" }]} />);
    expect(screen.queryByText(/^сейчас/)).toBeNull();
    // nowIndex на пустом месяце — тоже без подписи.
    rerender(<TrendChart {...base} nowIndex={12} title="Год" series={[{ key: "h", label: "Люди", values, className: "fill-accent" }]} />);
    expect(screen.queryByText(/^сейчас/)).toBeNull();
  });

  it("подписи месяцев — первый и последний", () => {
    const values = months.map(() => 10);
    render(<TrendChart {...base} title="T" series={[{ key: "a", label: "A", values, className: "fill-accent" }]} />);
    expect(screen.getByText(/сент\.? 2025/i)).toBeInTheDocument();
    expect(screen.getByText(/сент\.? 2026/i)).toBeInTheDocument();
  });

  it("stacked: высота стопки = сумме серий, легенда по сериям", () => {
    const a = months.map(() => 10);
    const b = months.map(() => 20);
    const c = months.map(() => 30);
    const { container } = render(
      <TrendChart
        {...base}
        title="Отсутствия"
        stacked
        series={[
          { key: "a", label: "Отпуск", values: a, className: "fill-accent" },
          { key: "b", label: "Больничный", values: b, className: "fill-warning" },
          { key: "c", label: "Прочее", values: c, className: "fill-danger" },
        ]}
      />,
    );
    const lastX = [...container.querySelectorAll("rect[data-bar]")].filter((r) => r.getAttribute("data-month") === months[12].month);
    expect(lastX).toHaveLength(3);
    const sum = lastX.reduce((s, r) => s + Number(r.getAttribute("height")), 0);
    // сумма 60 = потолок шкалы 60 → стопка во всю высоту поля
    const ticks = [...container.querySelectorAll("text[data-tick]")].map((n) => n.textContent);
    expect(ticks.at(-1)).toBe("60");
    const plotH = Number(container.querySelector("svg[role=img]")!.getAttribute("data-plot-h"));
    expect(sum).toBeCloseTo(plotH, 5);
    expect(screen.getByText("Отпуск")).toBeInTheDocument();
    expect(screen.getByText("Больничный")).toBeInTheDocument();
    expect(screen.getByText("сейчас 60")).toBeInTheDocument();
  });

  it("сноска и заголовок выводятся; все месяцы пусты — без «сейчас»", () => {
    render(
      <TrendChart
        {...base}
        title="Пробег"
        footnote="по нынешнему составу депо"
        series={[{ key: "k", label: "km", values: months.map(() => null), className: "fill-accent" }]}
      />,
    );
    expect(screen.getByText("Пробег")).toBeInTheDocument();
    expect(screen.getByText("по нынешнему составу депо")).toBeInTheDocument();
    expect(screen.queryByText(/сейчас/)).toBeNull();
  });

  it("emptyText: данных нет вовсе — вместо пустых осей текст; есть хоть месяц — график как обычно", () => {
    const empty = "Пока мало показаний пробега для расчёта по месяцам — график появится после следующих показаний";
    const { container, rerender } = render(
      <TrendChart
        {...base}
        title="Пробег"
        emptyText={empty}
        footnote="по нынешнему составу депо"
        series={[{ key: "k", label: "km", values: months.map(() => null), className: "fill-accent" }]}
      />,
    );
    expect(screen.getByText(empty)).toBeInTheDocument();
    expect(container.querySelector("svg[role=img]")).toBeNull();
    expect(container.querySelectorAll("text[data-tick]")).toHaveLength(0);
    expect(screen.getByText("Пробег")).toBeInTheDocument();
    rerender(
      <TrendChart
        {...base}
        title="Пробег"
        emptyText={empty}
        series={[{ key: "k", label: "km", values: months.map((_, i) => (i === 12 ? 3 : null)), className: "fill-accent" }]}
      />,
    );
    expect(screen.queryByText(empty)).toBeNull();
    expect(container.querySelector("svg[role=img]")).not.toBeNull();
  });

  describe("цифры месяца при наведении", () => {
    const stackedSeries = (first: number | null) => [
      { key: "v", label: "Отпуск", values: months.map((_, i) => (i === 0 ? first : 12)), className: "fill-warning" },
      { key: "s", label: "Больничный", values: months.map((_, i) => (i === 0 ? first : 3)), className: "fill-danger" },
      { key: "o", label: "Прочее", values: months.map((_, i) => (i === 0 ? first : 1)), className: "fill-muted-foreground" },
    ];

    it("stacked: наведение и фокус на столбике показывают разбивку и сумму", () => {
      const { container } = render(
        <TrendChart {...base} title="Отсутствия" stacked unit="раб. дн." totalLabel="всего" series={stackedSeries(5)} />,
      );
      expect(screen.queryByRole("tooltip")).toBeNull();
      const cols = container.querySelectorAll("[data-col]");
      expect(cols).toHaveLength(13);
      fireEvent.mouseEnter(cols[12]);
      expect(screen.getByRole("tooltip")).toHaveTextContent(/^сентябрь 2026( г\.)?: Отпуск 12 · Больничный 3 · Прочее 1 — всего 16 раб\. дн\.$/);
      fireEvent.mouseLeave(cols[12].parentElement!);
      expect(screen.queryByRole("tooltip")).toBeNull();
      fireEvent.focus(cols[0]);
      expect(screen.getByRole("tooltip")).toHaveTextContent("Отпуск 5 · Больничный 5 · Прочее 5 — всего 15 раб. дн.");
    });

    it("одна серия: «месяц: N единица»", () => {
      const { container } = render(
        <TrendChart {...base} title="Численность" unit="чел." series={[{ key: "h", label: "Люди", values: months.map(() => 52), className: "fill-accent" }]} />,
      );
      fireEvent.mouseEnter(container.querySelectorAll("[data-col]")[12]);
      expect(screen.getByRole("tooltip")).toHaveTextContent(/^сентябрь 2026( г\.)?: 52 чел\.$/);
    });

    it("текущий месяц подписан currentLabel на оси и в подсказке; digits — десятые у «сейчас» и в подсказке", () => {
      const values = months.map((_, i) => (i === 12 ? 2.45 : 3.2));
      const { container } = render(
        <TrendChart
          {...base}
          title="Пробег, тыс. км"
          unit="тыс. км"
          currentLabel="сентябрь, по 30-е"
          digits={1}
          series={[{ key: "km", label: "Пробег", values, className: "fill-accent" }]}
        />,
      );
      expect(screen.getByText("сентябрь, по 30-е")).toBeInTheDocument();
      expect(screen.queryByText(/^сент\.? 2026$/i)).toBeNull();
      expect(screen.getByText(/^сейчас 2,5$/)).toBeInTheDocument();
      const cols = container.querySelectorAll("[data-col]");
      fireEvent.mouseEnter(cols[12]);
      expect(screen.getByRole("tooltip")).toHaveTextContent(/^сентябрь, по 30-е: 2,5 тыс\. км$/);
      fireEvent.mouseLeave(cols[12].parentElement!);
      fireEvent.mouseEnter(cols[0]);
      expect(screen.getByRole("tooltip")).toHaveTextContent(/^сентябрь 2025( г\.)?: 3,2 тыс\. км$/);
    });

    it("пустой месяц — ни колонки, ни <title>; у остальных <title> есть", () => {
      const { container } = render(<TrendChart {...base} title="Отсутствия" stacked unit="раб. дн." totalLabel="всего" series={stackedSeries(null)} />);
      expect(container.querySelectorAll("[data-col]")).toHaveLength(12);
      const titles = [...container.querySelectorAll("svg [data-col-title] title")].map((n) => n.textContent);
      expect(titles).toHaveLength(12);
      expect(titles.some((x) => /сентябрь 2025/.test(x ?? ""))).toBe(false);
      expect(titles.at(-1)).toMatch(/всего 16 раб\. дн\.$/);
      expect(screen.queryByRole("tooltip")).toBeNull();
    });
  });
});
