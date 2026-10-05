// График трендов дашбордов: SVG, пустой месяц (null) без подписи «0»,
// шкала круглыми шагами, «сейчас N» справа, стопка = сумма серий.
import { cleanup, render, screen } from "@testing-library/react";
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
});
