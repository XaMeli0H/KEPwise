// График по дням: 14 столбиков с сегодня, стопка = сумма видов, «сейчас N» —
// сегодняшний итог, выходные и праздники с полосой и пометкой в подсказке.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { addDays } from "@/lib/tourenplanung/week";
import { readFileSync } from "node:fs";
import { chartDayColumn, DailyChart } from "./daily-chart";

afterEach(cleanup);

// пн 26.10.2026 … вс 08.11.2026: окно через границу месяца
const dates = Array.from({ length: 14 }, (_, i) => addDays("2026-10-26", i));
const off = (d: string) => (d === "2026-11-01" ? "Allerheiligen" : [0, 6].includes(new Date(`${d}T12:00:00Z`).getUTCDay()) ? "выходной" : null);
const days = dates.map((date) => ({ date, off: off(date) }));
const series = [
  { key: "v", label: "Отпуск", values: dates.map((_, i) => (i === 0 ? 3 : 1)), className: "fill-warning" },
  { key: "s", label: "Больничный", values: dates.map((_, i) => (i === 0 ? 1 : 0)), className: "fill-danger" },
  { key: "o", label: "Прочее", values: dates.map(() => 0), className: "fill-muted-foreground" },
];
const base = { title: "Отсутствуют по дням", days, series, nowLabel: "сейчас", totalTemplate: "всего {count} чел.", locale: "ru" as const };

describe("DailyChart", () => {
  it("14 колонок; «сейчас» — итог сегодняшнего дня; нулевые серии без столбиков", () => {
    const { container } = render(<DailyChart {...base} />);
    expect(container.querySelectorAll("[data-col]")).toHaveLength(14);
    expect(screen.getByText("сейчас 4")).toBeInTheDocument();
    // сегодня: отпуск + больничный; остальные 13 дней — только отпуск
    expect(container.querySelectorAll("rect[data-bar]")).toHaveLength(15);
    const ticks = [...container.querySelectorAll("text[data-tick]")].map((n) => n.textContent);
    expect(ticks).toEqual(["0", "1", "2", "3", "4"]);
    const todayBars = [...container.querySelectorAll("rect[data-bar]")].filter((r) => r.getAttribute("data-date") === dates[0]);
    const plotH = Number(container.querySelector("svg[role=img]")!.getAttribute("data-plot-h"));
    expect(todayBars.reduce((s, r) => s + Number(r.getAttribute("height")), 0)).toBeCloseTo(plotH, 5);
  });

  it("выходные и праздник — полоса под столбиком; подписи дня недели и числа у каждого столбика, месяц у начала и у 1-го", () => {
    const { container } = render(<DailyChart {...base} />);
    // сб 31, вс 1 (праздник), сб 7, вс 8
    expect(container.querySelectorAll("rect[data-off]")).toHaveLength(4);
    expect(container.querySelectorAll("text[data-weekday]")).toHaveLength(14);
    expect([...container.querySelectorAll("text[data-day]")].map((n) => n.textContent)).toEqual(
      ["26", "27", "28", "29", "30", "31", "1", "2", "3", "4", "5", "6", "7", "8"],
    );
    const months = [...container.querySelectorAll("text[data-month]")].map((n) => n.textContent);
    expect(months).toHaveLength(2);
    expect(months[0]).toMatch(/^окт/);
    expect(months[1]).toMatch(/^нояб/);
  });

  it("подсказка при наведении и фокусе: дата, пометка выходного или праздника, разбивка и сумма", () => {
    const { container } = render(<DailyChart {...base} />);
    const cols = container.querySelectorAll("[data-col]");
    fireEvent.mouseEnter(cols[0]);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^пн, 26 окт\.: Отпуск 3 · Больничный 1 · Прочее 0 — всего 4 чел\.$/);
    fireEvent.mouseLeave(cols[0].parentElement!);
    expect(screen.queryByRole("tooltip")).toBeNull();
    fireEvent.focus(cols[5]);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^сб, 31 окт\. \(выходной\): Отпуск 1 · Больничный 0 · Прочее 0 — всего 1 чел\.$/);
    fireEvent.blur(cols[5]);
    fireEvent.focus(cols[6]);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^вс, 1 нояб\. \(Allerheiligen\):/);
  });

  it("без больничных (провайдер): легенда и подсказка без этого слоя", () => {
    const { container } = render(<DailyChart {...base} series={[series[0], series[2]]} />);
    expect(screen.queryByText("Больничный")).toBeNull();
    fireEvent.mouseEnter(container.querySelectorAll("[data-col]")[0]);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/: Отпуск 3 · Прочее 0 — всего 3 чел\.$/);
  });

  it("пустое окно: шкала 0–1, «сейчас 0», подсказка у каждого дня", () => {
    const zero = series.map((s) => ({ ...s, values: dates.map(() => 0) }));
    const { container } = render(<DailyChart {...base} series={zero} footnote="по нынешнему составу депо" />);
    expect(container.querySelectorAll("rect[data-bar]")).toHaveLength(0);
    expect(screen.getByText("сейчас 0")).toBeInTheDocument();
    expect(container.querySelectorAll("svg [data-col-title] title")).toHaveLength(14);
    expect(screen.getByText("по нынешнему составу депо")).toBeInTheDocument();
  });
});

// «Все локации» (08.10): праздник лишь в части локаций — рабочий день для
// остальных. Полосы и приглушённой подписи нет, название с локациями — в подсказке.
describe("праздник не во всех локациях", () => {
  it("chartDayColumn: полоса только у offDay; частичный праздник — пометка без полосы", () => {
    expect(chartDayColumn({ date: "2026-11-01", offDay: true, holiday: "allSaints" }, "Allerheiligen", "выходной")).toEqual({
      date: "2026-11-01",
      off: "Allerheiligen",
    });
    expect(chartDayColumn({ date: "2026-11-02", offDay: false, holiday: "allSaints" }, "Allerheiligen · Süd", "выходной")).toEqual({
      date: "2026-11-02",
      off: null,
      note: "Allerheiligen · Süd",
    });
    expect(chartDayColumn({ date: "2026-10-31", offDay: true }, null, "выходной")).toEqual({ date: "2026-10-31", off: "выходной" });
    expect(chartDayColumn({ date: "2026-10-27", offDay: false }, null, "выходной")).toEqual({ date: "2026-10-27", off: null });
  });

  it("рабочий день с частичным праздником — без полосы, в подсказке праздник и локации", () => {
    const partial = days.map((d) => (d.date === "2026-10-29" ? { ...d, off: null, note: "Reformationstag · Süd" } : d));
    const { container } = render(<DailyChart {...base} days={partial} />);
    // Те же четыре полосы, что без праздника (сб, вс, сб, вс): у четверга полосы нет.
    expect(container.querySelectorAll("rect[data-off]")).toHaveLength(4);
    fireEvent.focus(container.querySelectorAll("[data-col]")[3]);
    expect(screen.getByRole("tooltip")).toHaveTextContent(/^чт, 29 окт\. \(Reformationstag · Süd\):/);
  });

  it("обе сводки ПК строят столбики через chartDayColumn, а не «праздник → полоса»", () => {
    for (const file of ["src/components/dashboard/fleet-dashboard.tsx", "src/components/dashboard/employees-dashboard.tsx"]) {
      const src = readFileSync(file, "utf8");
      expect(src, file).toMatch(/chartDayColumn\(d, d\.holiday \? holidayText\(d\) : null/);
      expect(src, file).not.toMatch(/off: d\.holiday \?/);
    }
  });
});
